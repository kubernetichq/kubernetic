//go:build windows || linux

package selfupdate

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// stagingPrefix names the folder beside the app the new one is downloaded to
// and checked in: on the same volume, so it is put in place by a rename.
const stagingPrefix = ".Kubernetic-update-"

const (
	// trialTimeout is what the new app gets to say its version: long, for an
	// antivirus that reads all of it first.
	trialTimeout = 2 * time.Minute
	// endTimeout is what the old app gets to end before the new one opens.
	endTimeout = time.Minute
)

// Installer replaces the file this process runs from.
type Installer struct {
	// exe is the app's path: wherever it is, under whatever name, which it
	// keeps, or shortcuts to it would break.
	exe string
	// env is the environment the app started with, before it took the login
	// shell's: what it is opened again with.
	env []string
	// staging, once installed, holds what the update left to remove.
	staging string
}

// New is the running app's installer. It fails where the app can't be
// replaced: installed by a package manager (a ManagedError), or in a folder
// the user can't write to. env is the environment the app started with. It may
// ask the system's package managers, which takes a moment: never at startup.
func New(env []string) (*Installer, error) {
	exe, err := executable()
	if err != nil {
		return nil, err
	}
	return forExe(exe, env)
}

func executable() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	return filepath.EvalSymlinks(exe)
}

func forExe(exe string, env []string) (*Installer, error) {
	if by := manager(exe); by != "" {
		return nil, &ManagedError{By: by}
	}
	// Tried, not read off the permissions: on Windows only trying tells.
	dir, err := os.MkdirTemp(filepath.Dir(exe), stagingPrefix)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrUnsupported, err)
	}
	os.Remove(dir)
	return &Installer{exe: exe, env: env}, nil
}

// managerOf is the package manager whose folder path is in, by a part of the
// path only it has: "" for none.
func managerOf(path string, folders map[string]string) string {
	path = strings.ToLower(filepath.ToSlash(path))
	for folder, by := range folders {
		if strings.Contains(path, folder) {
			return by
		}
	}
	return ""
}

// Install downloads the new app beside the running one, checks it (its
// checksum, on Windows its signature, that it runs here and is version), and
// only then puts it in the running one's place.
func (i *Installer) Install(ctx context.Context, version string, d domain.Download, downloaded func(int, bool)) (err error) {
	dir := filepath.Dir(i.exe)
	// What an install cut short left behind.
	if entries, err := os.ReadDir(dir); err == nil {
		for _, e := range entries {
			if strings.HasPrefix(e.Name(), stagingPrefix) {
				os.RemoveAll(filepath.Join(dir, e.Name()))
			}
		}
	}
	staging, err := os.MkdirTemp(dir, stagingPrefix)
	if err != nil {
		return err
	}
	defer func() {
		if err != nil {
			os.RemoveAll(staging)
		}
	}()
	hide(staging)
	next := filepath.Join(staging, "Kubernetic")
	if runtime.GOOS == "windows" {
		next += ".exe" // or Windows won't run it
	}
	if err := download(ctx, d.URL, d.SHA256, next, func(p int) { downloaded(p, false) }); err != nil {
		return err
	}
	downloaded(100, true)
	// Before anything runs it.
	if err := verifySignature(next); err != nil {
		return err
	}
	if err := os.Chmod(next, 0o755); err != nil {
		return err
	}
	if err := i.try(ctx, next, version); err != nil {
		return err
	}
	if err := swap(next, i.exe, staging); err != nil {
		return fmt.Errorf("replacing %s: %w", i.exe, err)
	}
	i.staging = staging
	return nil
}

// try runs the new app for its version. It refuses one that isn't version (an
// older one, good in all else, offered as new), or that doesn't start here:
// an older system, or on Linux a library it lacks.
func (i *Installer) try(ctx context.Context, next, version string) error {
	ctx, cancel := context.WithTimeout(ctx, trialTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, next, "version")
	cmd.Env, cmd.SysProcAttr = i.env, background()
	out, err := output(cmd)
	if err != nil {
		return fmt.Errorf("version %s doesn't run on this machine: %w", version, err)
	}
	if got := strings.TrimPrefix(strings.TrimSpace(string(out)), "v"); got != version {
		return fmt.Errorf("the update is version %s, not %s", got, version)
	}
	return nil
}

// Relaunch starts the new app, which waits for this process to end before it
// opens (AfterUpdate): until then it would only bring this one's window up.
func (i *Installer) Relaunch() error {
	if i.staging == "" {
		return errors.New("nothing was installed")
	}
	cmd := exec.Command(i.exe, RelaunchCommand, strconv.Itoa(os.Getpid()), i.staging)
	cmd.Env, cmd.SysProcAttr = i.env, background()
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

// AfterUpdate is the new app's start, its args what Relaunch gave: it waits
// for the old one to end, a minute at most, and removes what it left. An old
// one that hasn't ended by then is left alone: the new one opens the next
// time the user does.
func AfterUpdate(args []string) error {
	if len(args) != 2 {
		return fmt.Errorf("%s is for the app to run, not for you", RelaunchCommand)
	}
	pid, err := strconv.Atoi(args[0])
	if err != nil {
		return err
	}
	exe, err := executable()
	if err != nil {
		return err
	}
	// Never a folder that isn't an update's, beside this app.
	staging := filepath.Clean(args[1])
	if filepath.Dir(staging) != filepath.Dir(exe) || !strings.HasPrefix(filepath.Base(staging), stagingPrefix) {
		return fmt.Errorf("%s holds no update of %s", staging, exe)
	}
	if err := waitForEnd(pid, endTimeout); err != nil {
		return err
	}
	// Windows may hold the old file a moment longer (an antivirus, a
	// credential plugin it still runs). Left there, the next install removes
	// it.
	for range 20 {
		if os.RemoveAll(staging) == nil {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	return nil
}

// ShipIt is for macOS, the one 4.x updates itself on through it.
func ShipIt([]string) error { return ErrUnsupported }
