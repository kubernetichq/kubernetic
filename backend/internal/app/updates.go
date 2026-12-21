package app

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"sync"
	"time"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// UpdateInterval is how often the portal checks for a newer version: at
// most once in it, however often it starts.
const UpdateInterval = 24 * time.Hour

// ReleaseFeed tells the latest release (www.kubernetic.com's latest.json).
type ReleaseFeed interface {
	Latest(ctx context.Context) (domain.Release, error)
}

// UpdateCheck is a check that answered: when, and what it found.
type UpdateCheck struct {
	At      time.Time
	Release domain.Release
}

// UpdateChecks keeps the last check that answered where a restart finds it
// (run locally, a file), so starting again the same day asks nothing.
// Load fails with fs.ErrNotExist before the first.
type UpdateChecks interface {
	Load() (UpdateCheck, error)
	Save(UpdateCheck) error
}

// Updates checks for a newer version than the one running, once a day while
// enabled (`updates.check`): at start, unless the last check that answered
// (checks, when kept) was less than a day ago, whose answer then stands
// until the next is due. So an install asks at most once a day however
// often it starts, and the day's checks count the installs alive, with no
// identifier. A check that fails (offline, or the feed over its daily limit)
// keeps what the last one found and waits for the next: it is never an error
// anyone sees. Only a release checks: a build from source has nothing to
// update to.
type Updates struct {
	feed    ReleaseFeed
	checks  UpdateChecks
	current string
	// platform is GOOS-GOARCH; app, whether this is the desktop app, which
	// is offered its platform's download.
	platform string
	app      bool

	// installer, in a desktop app that can replace itself, installs an
	// update; quit then closes the app, for the new one to open.
	quit func()

	mu        sync.Mutex
	installer UpdateInstaller
	// managedBy is the package manager that installed the desktop app, which
	// updates it then; "" when none did.
	managedBy string
	// undecided is while FindInstaller hasn't answered.
	undecided bool
	enabled   bool
	// asked is whether the user has had a check made themselves: what it
	// found is told whether or not daily checks are on.
	asked bool
	// install is the last install asked for, of installing's version.
	install    *domain.UpdateInstall
	installing string
	latest     *domain.Release
	// wake tells Run checks were just turned on: it checks, if one is due.
	wake chan struct{}
}

// NewUpdates checks feed for a version newer than current, for the desktop
// app (app) or the portal on platform, keeping each answer in checks (nil:
// in memory only).
func NewUpdates(feed ReleaseFeed, checks UpdateChecks, current, platform string, app bool) *Updates {
	return &Updates{feed: feed, checks: checks, current: current, platform: platform, app: app, wake: make(chan struct{}, 1)}
}

// UpdateInstaller replaces the running app with a newer one.
type UpdateInstaller interface {
	// Install downloads version, says how far it has got (0 to 100, then
	// that all is downloaded), checks it is ours, and puts it in the
	// running app's place. When it fails the app is as it was.
	Install(ctx context.Context, version string, d domain.Download, downloaded func(percent int, done bool)) error
	// Relaunch has the app opened again once this process has ended.
	Relaunch() error
}

// FindInstaller asks find, in the background, how the desktop app is updated
// where it is: by the installer it gives, by the package manager it names (as
// it follows "installed by"), or, with neither, by a download. It may ask the
// system's package managers, so nothing waits for it: until it answers, an
// update is told as Undecided. quit closes the app once the new one is in its
// place.
func (u *Updates) FindInstaller(find func() (i UpdateInstaller, managedBy string), quit func()) *Updates {
	u.undecided, u.quit = true, quit
	go func() {
		i, by := find()
		u.mu.Lock()
		defer u.mu.Unlock()
		u.installer, u.managedBy, u.undecided = i, by, false
	}()
	return u
}

// Install installs the newer version in the app's place and reopens it, in
// the background, until ctx (the app's) ends: Available says how far it has
// got. Asked again while it runs, it goes on.
func (u *Updates) Install(ctx context.Context, log *slog.Logger) error {
	update, _ := u.Available()
	if update == nil || !update.Installable {
		return &domain.Error{Status: 409, Reason: "Conflict", Message: "there is no update this app can install"}
	}
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.install != nil && u.install.Phase != domain.UpdateFailed {
		return nil
	}
	u.installing, u.install = update.Version, &domain.UpdateInstall{Phase: domain.UpdateDownloading}
	go u.runInstall(ctx, update.Version, *update.Download, log)
	return nil
}

func (u *Updates) runInstall(ctx context.Context, version string, d domain.Download, log *slog.Logger) {
	set := func(s domain.UpdateInstall) {
		u.mu.Lock()
		defer u.mu.Unlock()
		u.install = &s
	}
	log.Info("installing an update", "version", version, "running", u.current)
	err := u.installer.Install(ctx, version, d, func(percent int, done bool) {
		if done {
			set(domain.UpdateInstall{Phase: domain.UpdateInstalling, Percent: 100})
			return
		}
		set(domain.UpdateInstall{Phase: domain.UpdateDownloading, Percent: percent})
	})
	if err != nil {
		log.Warn("the update was not installed", "version", version, "err", err)
		set(domain.UpdateInstall{Phase: domain.UpdateFailed, Error: err.Error()})
		return
	}
	set(domain.UpdateInstall{Phase: domain.UpdateRestarting, Percent: 100})
	log.Info("update installed: restarting", "version", version)
	// Installed already: without a relaunch, the user opens it themselves.
	if err := u.installer.Relaunch(); err != nil {
		log.Warn("the app won't reopen by itself", "err", err)
	}
	u.quit()
}

// SetEnabled turns checks on or off; turned on, one is made if due.
func (u *Updates) SetEnabled(on bool) {
	u.mu.Lock()
	defer u.mu.Unlock()
	if on && !u.enabled {
		select {
		case u.wake <- struct{}{}:
		default:
		}
	}
	u.enabled = on
}

// Available is the newer release, if one is known; checked says whether a
// check has answered at all, so that none means up to date. Neither while
// checks are off.
func (u *Updates) Available() (update *domain.Update, checked bool) {
	u.mu.Lock()
	defer u.mu.Unlock()
	if !(u.enabled || u.asked) || u.latest == nil {
		return nil, false
	}
	r := u.latest
	if !domain.Newer(r.Version, u.current) {
		return nil, true
	}
	update = &domain.Update{Version: r.Version, Notes: r.Notes, URL: r.URL}
	if u.undecided {
		update.Undecided = true
	} else if u.managedBy != "" {
		update.ManagedBy = u.managedBy
	} else if d, ok := r.Downloads[u.platform]; ok && u.app {
		update.Download = &d
		update.Installable = u.installer != nil && d.SHA256 != ""
	}
	// An install under way is told of whatever a later check found.
	if u.install != nil && (u.installing == r.Version || u.install.Phase != domain.UpdateFailed) {
		i := *u.install
		update.Install = &i
	}
	return update, true
}

// Run checks until ctx ends: when due (now, unless the kept check is less
// than interval old), then every interval, and when checks are turned back
// on if one is due by then.
func (u *Updates) Run(ctx context.Context, interval time.Duration, log *slog.Logger) {
	if _, ok := domain.ReleaseVersion(u.current); !ok {
		log.Debug("no update checks: not a release", "version", u.current)
		return
	}
	next := time.Now()
	if u.checks != nil {
		switch last, err := u.checks.Load(); {
		case err == nil:
			u.mu.Lock()
			u.latest = &last.Release
			u.mu.Unlock()
			// A check from the future (the clock went back) is due now.
			if age := time.Since(last.At); age >= 0 && age < interval {
				next = last.At.Add(interval)
			}
		case !errors.Is(err, fs.ErrNotExist):
			log.Debug("no last update check to read", "err", err)
		}
	}
	for {
		u.mu.Lock()
		on := u.enabled
		u.mu.Unlock()
		if on && !time.Now().Before(next) {
			u.check(ctx, log)
			next = time.Now().Add(interval)
		}
		// Off, nothing is due until checks are turned back on.
		var due <-chan time.Time
		var t *time.Timer
		if on {
			t = time.NewTimer(time.Until(next))
			due = t.C
		}
		select {
		case <-ctx.Done():
		case <-u.wake:
		case <-due:
		}
		if t != nil {
			t.Stop()
		}
		if ctx.Err() != nil {
			return
		}
	}
}

// CheckNow checks because the user asked, whenever the last check was and
// even with daily checks off. Unlike those, it says when it fails.
func (u *Updates) CheckNow(ctx context.Context, log *slog.Logger) error {
	if _, ok := domain.ReleaseVersion(u.current); !ok {
		return &domain.Error{Status: 409, Reason: "Conflict", Message: "this is a build from source (" + u.current + "): only a release has updates to look for"}
	}
	if err := u.ask(ctx, log); err != nil {
		log.Info("couldn't check for a newer version", "err", err)
		return &domain.Error{Status: 503, Reason: "ServiceUnavailable", Message: "couldn't check for a newer version: " + err.Error()}
	}
	u.mu.Lock()
	u.asked = true
	u.mu.Unlock()
	return nil
}

func (u *Updates) check(ctx context.Context, log *slog.Logger) {
	if err := u.ask(ctx, log); err != nil && ctx.Err() == nil {
		log.Info("couldn't check for a newer version; trying again tomorrow", "err", err)
	}
}

// ask asks the feed, and keeps what it answers.
func (u *Updates) ask(ctx context.Context, log *slog.Logger) error {
	r, err := u.feed.Latest(ctx)
	if err != nil {
		return err
	}
	u.mu.Lock()
	u.latest = &r
	u.mu.Unlock()
	if u.checks != nil {
		if err := u.checks.Save(UpdateCheck{At: time.Now(), Release: r}); err != nil {
			log.Debug("couldn't keep the update check", "err", err)
		}
	}
	if domain.Newer(r.Version, u.current) {
		log.Info("a newer version is out", "version", r.Version, "running", u.current)
	}
	return nil
}
