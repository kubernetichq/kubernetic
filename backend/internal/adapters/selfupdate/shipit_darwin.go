package selfupdate

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"syscall"
)

// Kubernetic 4.x (Electron) installs this app in its own place, then runs the
// updater it expects inside the new one to open it:
//
//	Contents/Frameworks/Squirrel.framework/Resources/ShipIt ___launch___ <app>
//
// Without it the app stays closed, and launchd retries the missing file for
// good. `make desktop` puts a link to this binary there.
//
// 4.x may install as root, once the user gives an administrator's password.
// The app is then root's, and could never replace itself (forApp): so it is
// given to the user first, as if they had dragged it there.

// shipItLaunch is what 4.x's updater asks the new app's to open it with.
const shipItLaunch = "___launch___"

// ShipIt answers 4.x's updater: it opens the app it is in, whatever path it
// is given. Asked anything else (launchd running 4.x's leftover job again) it
// has nothing to do, and says so by succeeding, which ends that job.
func ShipIt(args []string) error {
	if len(args) == 0 || args[0] != shipItLaunch {
		return nil
	}
	app, err := bundle()
	if err != nil {
		return err
	}
	if os.Geteuid() == 0 {
		// Opened all the same: it only has to be downloaded to be updated.
		if err := giveToUser(app); err != nil {
			fmt.Fprintln(os.Stderr, "the app stays root's:", err)
		}
	}
	return open(app)
}

// giveToUser makes app, root's, the property of whoever is logged in at the
// screen.
func giveToUser(app string) error {
	info, err := os.Stat("/dev/console")
	if err != nil {
		return err
	}
	user := owner(info)
	if user == 0 {
		return errors.New("nobody is logged in")
	}
	return give(app, 0, user)
}

// give changes the owner of app and all in it. It runs as root on a path the
// user can write beside, so it changes nothing but what is from's in a folder
// that is from's, which the user can't have put there: through the folder
// opened once (os.Root, which no link leads out of), a link itself and never
// what it names, no file that has another name elsewhere, and each folder
// only after what is in it.
func give(app string, from, to uint32) error {
	root, err := os.OpenRoot(app)
	if err != nil {
		return err
	}
	defer root.Close()
	var walk func(dir string) error
	walk = func(dir string) error {
		info, err := root.Lstat(dir)
		if err != nil {
			return err
		}
		if !info.IsDir() || owner(info) != from {
			return fmt.Errorf("%s isn't a folder of user %d's", path.Join(app, dir), from)
		}
		entries, err := fs.ReadDir(root.FS(), dir)
		if err != nil {
			return err
		}
		for _, e := range entries {
			name := path.Join(dir, e.Name())
			if e.IsDir() {
				if err := walk(name); err != nil {
					return err
				}
				continue
			}
			info, err := root.Lstat(name)
			if err != nil {
				return err
			}
			if owner(info) != from || info.Sys().(*syscall.Stat_t).Nlink > 1 {
				continue
			}
			if err := root.Lchown(name, int(to), -1); err != nil {
				return err
			}
		}
		return root.Lchown(dir, int(to), -1)
	}
	return walk(".")
}

func owner(info fs.FileInfo) uint32 { return info.Sys().(*syscall.Stat_t).Uid }
