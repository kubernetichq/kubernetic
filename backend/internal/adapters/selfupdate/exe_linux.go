package selfupdate

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

// managed are the folders of package managers that install for one user, or
// where nothing is ever replaced.
var managed = map[string]string{
	"/cellar/":    "Homebrew",
	"/caskroom/":  "Homebrew",
	"/nix/store/": "Nix",
}

// owners ask each system package manager whose file path is: they succeed
// for a file of a package's.
var owners = [][]string{
	{"dpkg-query", "--search"},
	{"rpm", "--query", "--file"},
	{"pacman", "--query", "--owns"},
	{"apk", "info", "--who-owns"},
}

// ownersTimeout is what the package managers get to answer, all together:
// usually an instant, but dpkg reads the file list of every package, which
// took CI's machine, with many and a cold disk, more than 5 seconds.
const ownersTimeout = time.Minute

// manager is who installed exe, "" when the user put it there.
func manager(exe string) string {
	if _, err := os.Stat("/.flatpak-info"); err == nil {
		return "Flatpak"
	}
	// At the root only: ~/snap is where a browser from Snap may download to.
	if strings.HasPrefix(exe, "/snap/") {
		return "Snap"
	}
	if by := managerOf(exe, managed); by != "" {
		return by
	}
	// No package has files in a home.
	if home, err := os.UserHomeDir(); err == nil && strings.HasPrefix(exe, filepath.Clean(home)+"/") {
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), ownersTimeout)
	defer cancel()
	for _, o := range owners {
		if exec.CommandContext(ctx, o[0], append(o[1:len(o):len(o)], exe)...).Run() == nil {
			return "your package manager"
		}
	}
	if ctx.Err() != nil {
		slog.Warn("the package managers didn't say in time whether the app is theirs", "path", exe)
	}
	return ""
}

// verifySignature has nothing to check: Linux has no signature of its own for
// a program. The file is the one latest.json names, by its checksum, from our
// GitHub Release.
func verifySignature(string) error { return nil }

// hide does nothing: the folder's dot does.
func hide(string) {}

// swap puts next in exe's place, in one step: there is an app there at every
// moment. The running one keeps its file, which has no name anymore.
func swap(next, exe, _ string) error { return os.Rename(next, exe) }

// background is a session of its own, which outlives this app's.
func background() *syscall.SysProcAttr { return &syscall.SysProcAttr{Setsid: true} }

// waitForEnd waits for pid, which started this process, to end: it then has
// another parent. So never on a later process given the same ID.
func waitForEnd(pid int, timeout time.Duration) error {
	for end := time.Now().Add(timeout); os.Getppid() == pid; time.Sleep(50 * time.Millisecond) {
		if time.Now().After(end) {
			return errors.New("the app that was updated is still running")
		}
	}
	return nil
}
