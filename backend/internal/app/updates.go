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

	mu      sync.Mutex
	enabled bool
	latest  *domain.Release
	// wake tells Run checks were just turned on: it checks, if one is due.
	wake chan struct{}
}

// NewUpdates checks feed for a version newer than current, for the desktop
// app (app) or the portal on platform, keeping each answer in checks (nil:
// in memory only).
func NewUpdates(feed ReleaseFeed, checks UpdateChecks, current, platform string, app bool) *Updates {
	return &Updates{feed: feed, checks: checks, current: current, platform: platform, app: app, wake: make(chan struct{}, 1)}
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
	if !u.enabled || u.latest == nil {
		return nil, false
	}
	r := u.latest
	if !domain.Newer(r.Version, u.current) {
		return nil, true
	}
	update = &domain.Update{Version: r.Version, Notes: r.Notes, URL: r.URL}
	if d, ok := r.Downloads[u.platform]; ok && u.app {
		update.Download = &d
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

func (u *Updates) check(ctx context.Context, log *slog.Logger) {
	r, err := u.feed.Latest(ctx)
	if err != nil {
		if ctx.Err() == nil {
			log.Info("couldn't check for a newer version; trying again tomorrow", "err", err)
		}
		return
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
}
