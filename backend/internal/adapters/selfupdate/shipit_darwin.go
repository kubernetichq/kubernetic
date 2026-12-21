package selfupdate

// Kubernetic 4.x (Electron) installs this app in its own place, then runs the
// updater it expects inside the new one to open it:
//
//	Contents/Frameworks/Squirrel.framework/Resources/ShipIt ___launch___ <app>
//
// Without it the app stays closed, and launchd retries the missing file for
// good. `make desktop` puts a link to this binary there.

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
	return open(app)
}
