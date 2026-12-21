package selfupdate

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// requirement is what an update must be signed as: the app's own designated
// requirement (`codesign -d -r- Kubernetic.app`), a Developer ID signature of
// our Apple team on our bundle ID. Written here rather than read from the
// running app, so a build signed otherwise never lowers it.
const requirement = `=identifier "com.kubernetic.desktop" and anchor apple generic` +
	` and certificate 1[field.1.2.840.113635.100.6.2.6] /* Developer ID CA */` +
	` and certificate leaf[field.1.2.840.113635.100.6.1.13] /* Developer ID Application */` +
	` and certificate leaf[subject.OU] = W97SF6G9ZU`

// stagingPrefix names the folder beside the app the new one is copied to and
// checked in: on the same volume, so the two are swapped by a rename.
const stagingPrefix = ".Kubernetic-update-"

// Installer replaces the app bundle this process runs from.
type Installer struct {
	// app is the bundle's path: wherever it is, under whatever name.
	app string
	// env is the environment the app started with, before it took the login
	// shell's: what it is opened again with.
	env []string
	// staging, once installed, holds the app that was replaced.
	staging string
}

// New is the running app's installer. It fails where the app can't be
// replaced: not run from a bundle, from the disk image or the read-only copy
// macOS runs a just-downloaded app from (both read-only), or in a folder the
// user can't write to. Call it before the environment changes.
func New() (*Installer, error) {
	app, err := bundle()
	if err != nil {
		return nil, err
	}
	return forApp(app)
}

// bundle is the app this process runs from.
func bundle() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	if exe, err = filepath.EvalSymlinks(exe); err != nil {
		return "", err
	}
	macOS := filepath.Dir(exe)
	app := filepath.Dir(filepath.Dir(macOS))
	if filepath.Base(macOS) != "MacOS" || filepath.Ext(app) != ".app" {
		return "", fmt.Errorf("%w: %s is not in an app bundle", ErrUnsupported, exe)
	}
	return app, nil
}

func forApp(app string) (*Installer, error) {
	// The folder to rename in it, the bundle because moving a folder
	// elsewhere rewrites its "..".
	for _, p := range []string{filepath.Dir(app), app} {
		if err := unix.Access(p, unix.W_OK); err != nil {
			return nil, fmt.Errorf("%w: %s: %w", ErrUnsupported, p, err)
		}
	}
	return &Installer{app: app, env: os.Environ()}, nil
}

// Install downloads the disk image, copies the app in it beside the running
// one, checks that copy (signature, version, the macOS it needs), and swaps
// the two in one step: there is an app in its place at every moment.
func (i *Installer) Install(ctx context.Context, version string, d domain.Download, downloaded func(int, bool)) (err error) {
	dir := filepath.Dir(i.app)
	// What an install cut short left behind.
	if old, err := filepath.Glob(filepath.Join(dir, stagingPrefix+"*")); err == nil {
		for _, p := range old {
			os.RemoveAll(p)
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
	dmg := filepath.Join(staging, "update.dmg")
	if err := download(ctx, d.URL, d.SHA256, dmg, func(p int) { downloaded(p, false) }); err != nil {
		return err
	}
	downloaded(100, true)
	next := filepath.Join(staging, "Kubernetic.app")
	if err := unpack(ctx, dmg, next); err != nil {
		return err
	}
	if err := verify(ctx, next, version); err != nil {
		return err
	}
	if err := unix.RenamexNp(next, i.app, unix.RENAME_SWAP); err != nil {
		return fmt.Errorf("replacing %s: %w", i.app, err)
	}
	i.staging = staging
	return nil
}

// unpack copies the app in the disk image dmg to app.
func unpack(ctx context.Context, dmg, app string) error {
	mount, err := os.MkdirTemp("", "kubernetic-update-")
	if err != nil {
		return err
	}
	// Only the empty folder, never RemoveAll: were it still mounted, that
	// would go through the image.
	defer os.Remove(mount)
	out, err := run(ctx, "/usr/bin/hdiutil", "attach", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", mount, dmg)
	// Detached by its device: a path that is no mount point stands for the
	// disk that holds it. And even when ctx has ended.
	if dev := device(string(out)); dev != "" {
		defer run(context.WithoutCancel(ctx), "/usr/bin/hdiutil", "detach", "-force", "-quiet", dev)
	}
	if err != nil {
		return fmt.Errorf("opening the disk image: %w", err)
	}
	if _, err := run(ctx, "/usr/bin/ditto", filepath.Join(mount, "Kubernetic.app"), app); err != nil {
		return fmt.Errorf("copying the new app: %w", err)
	}
	return nil
}

// device is the disk `hdiutil attach` made, the first it names: after what it
// says of the image's checksums, before the disk's partitions.
func device(attached string) string {
	for line := range strings.Lines(attached) {
		if f := strings.Fields(line); len(f) > 0 && strings.HasPrefix(f[0], "/dev/") {
			return f[0]
		}
	}
	return ""
}

// verify refuses an app that isn't ours, isn't version (an older one, with
// its good signature, offered as new), or that this macOS can't open.
func verify(ctx context.Context, app, version string) error {
	if _, err := run(ctx, "/usr/bin/codesign", "--verify", "--deep", "--strict", "--all-architectures", "-R", requirement, app); err != nil {
		return fmt.Errorf("the update isn't signed by Kubernetic's developer: %w", err)
	}
	got, err := plist(ctx, app, "CFBundleShortVersionString")
	if err != nil {
		return err
	}
	if got != version {
		return fmt.Errorf("the update is version %s, not %s", got, version)
	}
	needs, err := plist(ctx, app, "LSMinimumSystemVersion")
	if err != nil {
		return err
	}
	out, err := run(ctx, "/usr/bin/sw_vers", "-productVersion")
	if err != nil {
		return err
	}
	has := strings.TrimSpace(string(out))
	if older, err := olderThan(has, needs); err != nil {
		return err
	} else if older {
		return fmt.Errorf("version %s needs macOS %s or later: this Mac has %s", version, needs, has)
	}
	return nil
}

func plist(ctx context.Context, app, key string) (string, error) {
	out, err := run(ctx, "/usr/bin/plutil", "-extract", key, "raw", "-o", "-", filepath.Join(app, "Contents", "Info.plist"))
	if err != nil {
		return "", fmt.Errorf("the update's Info.plist: %w", err)
	}
	return strings.TrimSpace(string(out)), nil
}

// relaunch waits for the app ($1) to end, a minute at most, removes the one
// it replaced ($2) and opens the new ($3). Only then: a second launch while
// the first runs would only bring its window up. One that hasn't ended by then
// is left alone, with the files it runs from: the new one opens the next time
// the user does, and the next install removes the old.
const relaunch = `i=0
while kill -0 "$1" 2>/dev/null; do
  [ "$i" -lt 300 ] || exit 1
  /bin/sleep 0.2
  i=$((i+1))
done
/bin/rm -rf "$2"
exec /usr/bin/open "$3"`

// Relaunch leaves a shell behind, in a session of its own, that opens the app
// once this process has ended.
func (i *Installer) Relaunch() error {
	if i.staging == "" {
		return errors.New("nothing was installed")
	}
	cmd := exec.Command("/bin/sh", "-c", relaunch, "sh", strconv.Itoa(os.Getpid()), i.staging, i.app)
	cmd.Env, cmd.Dir = i.env, "/"
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

// run runs one of macOS' own tools, by its full path (PATH is the user's),
// its error what the tool said.
func run(ctx context.Context, name string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	var out, errOut bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errOut
	if err := cmd.Run(); err != nil {
		if said := strings.TrimSpace(errOut.String()); said != "" {
			err = errors.New(said)
		}
		return out.Bytes(), fmt.Errorf("%s: %w", filepath.Base(name), err)
	}
	return out.Bytes(), nil
}

// open opens app as Finder would. A variable for tests, which open nothing.
var open = func(app string) error {
	_, err := run(context.Background(), "/usr/bin/open", app)
	return err
}
