package app

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

type fakeFeed struct {
	mu      sync.Mutex
	release domain.Release
	err     error
	asked   int
}

func (f *fakeFeed) Latest(context.Context) (domain.Release, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked++
	return f.release, f.err
}

func (f *fakeFeed) set(r domain.Release, err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.release, f.err = r, err
}

func (f *fakeFeed) times() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.asked
}

var release520 = domain.Release{
	Version: "5.2.0", Notes: "### Fixed", URL: "https://github.com/kubernetichq/kubernetic/releases/tag/v5.2.0",
	Downloads: map[string]domain.Download{"darwin-arm64": {URL: "https://example/Kubernetic-5.2.0.dmg", MinimumOS: "macOS 11.0"}},
}

var quiet = slog.New(slog.NewTextHandler(io.Discard, nil))

func eventually(t *testing.T, cond func() bool) {
	t.Helper()
	for deadline := time.Now().Add(2 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		if cond() {
			return
		}
	}
	t.Fatal("timed out")
}

func TestUpdatesFindANewerVersion(t *testing.T) {
	feed := &fakeFeed{release: release520}
	u := NewUpdates(feed, nil, "v5.1.0", "darwin-arm64", true)
	u.SetEnabled(true)
	go u.Run(t.Context(), time.Hour, quiet)

	eventually(t, func() bool { up, _ := u.Available(); return up != nil })
	up, checked := u.Available()
	if !checked || up.Version != "5.2.0" || up.URL != release520.URL || up.Download == nil || up.Download.MinimumOS != "macOS 11.0" {
		t.Fatalf("got %+v, %v", up, checked)
	}
}

// Only the desktop app is offered a download; the portal in a browser is told of the release.
func TestUpdatesOfferADownloadToTheAppOnly(t *testing.T) {
	u := NewUpdates(&fakeFeed{}, nil, "5.1.0", "darwin-arm64", false)
	u.enabled, u.latest = true, &release520
	if up, _ := u.Available(); up == nil || up.Download != nil {
		t.Fatalf("got %+v", up)
	}
	u = NewUpdates(&fakeFeed{}, nil, "5.1.0", "linux-arm64", true)
	u.enabled, u.latest = true, &release520
	if up, _ := u.Available(); up == nil || up.Download != nil {
		t.Fatalf("no download for linux-arm64, got %+v", up)
	}
}

func TestUpdatesUpToDate(t *testing.T) {
	u := NewUpdates(&fakeFeed{}, nil, "v5.2.0", "darwin-arm64", true)
	u.enabled, u.latest = true, &release520
	if up, checked := u.Available(); up != nil || !checked {
		t.Fatalf("want up to date, got %+v, %v", up, checked)
	}
}

// A failed check is no error: what the last one found stays, and nothing is
// shown when none has answered.
func TestUpdatesKeepWhatTheLastCheckFound(t *testing.T) {
	feed := &fakeFeed{err: errors.New("offline")}
	u := NewUpdates(feed, nil, "5.1.0", "darwin-arm64", true)
	u.SetEnabled(true)
	u.check(context.Background(), quiet)
	if up, checked := u.Available(); up != nil || checked {
		t.Fatalf("want nothing, got %+v, %v", up, checked)
	}
	feed.set(release520, nil)
	u.check(context.Background(), quiet)
	feed.set(domain.Release{}, errors.New("429"))
	u.check(context.Background(), quiet)
	if up, _ := u.Available(); up == nil || up.Version != "5.2.0" {
		t.Fatalf("want 5.2.0 kept, got %+v", up)
	}
}

// Off, nothing is asked or shown; turned on, the check is at once.
func TestUpdatesOff(t *testing.T) {
	feed := &fakeFeed{release: release520}
	u := NewUpdates(feed, nil, "5.1.0", "darwin-arm64", true)
	go u.Run(t.Context(), time.Hour, quiet)
	time.Sleep(20 * time.Millisecond)
	if feed.times() != 0 {
		t.Fatal("asked while off")
	}
	u.SetEnabled(true)
	eventually(t, func() bool { return feed.times() == 1 })
	u.SetEnabled(false)
	if up, checked := u.Available(); up != nil || checked {
		t.Fatalf("want nothing while off, got %+v, %v", up, checked)
	}
}

// A build from source has nothing to update to, and asks nothing.
func TestUpdatesNotARelease(t *testing.T) {
	feed := &fakeFeed{release: release520}
	u := NewUpdates(feed, nil, "v5.1.0-3-gabc1234", "darwin-arm64", true)
	u.SetEnabled(true)
	u.Run(context.Background(), time.Hour, quiet) // returns at once
	if feed.times() != 0 {
		t.Fatal("a build from source asked")
	}
}

type memChecks struct {
	mu    sync.Mutex
	check *UpdateCheck
}

func (m *memChecks) Load() (UpdateCheck, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.check == nil {
		return UpdateCheck{}, fs.ErrNotExist
	}
	return *m.check, nil
}

func (m *memChecks) Save(c UpdateCheck) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.check = &c
	return nil
}

func (m *memChecks) at() time.Time {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.check == nil {
		return time.Time{}
	}
	return m.check.At
}

// Started again within a day of the last check, the portal asks nothing and
// shows what that check found: an install asks at most once a day.
func TestUpdatesAskOnceADayAcrossRestarts(t *testing.T) {
	feed := &fakeFeed{release: release520}
	checks := &memChecks{check: &UpdateCheck{At: time.Now().Add(-time.Hour), Release: release520}}
	u := NewUpdates(feed, checks, "5.1.0", "darwin-arm64", true)
	u.SetEnabled(true)
	go u.Run(t.Context(), time.Hour*24, quiet)
	eventually(t, func() bool { up, _ := u.Available(); return up != nil })
	time.Sleep(20 * time.Millisecond)
	if feed.times() != 0 {
		t.Fatal("asked again within a day")
	}
}

// A day after the last check, it asks at start, and keeps the answer.
func TestUpdatesAskWhenTheLastCheckIsADayOld(t *testing.T) {
	for name, at := range map[string]time.Time{
		"a day old":       time.Now().Add(-25 * time.Hour),
		"from the future": time.Now().Add(time.Hour),
		"none kept":       {},
	} {
		t.Run(name, func(t *testing.T) {
			feed := &fakeFeed{release: release520}
			checks := &memChecks{}
			if !at.IsZero() {
				checks.check = &UpdateCheck{At: at, Release: domain.Release{Version: "5.1.0"}}
			}
			u := NewUpdates(feed, checks, "5.1.0", "darwin-arm64", true)
			u.SetEnabled(true)
			go u.Run(t.Context(), 24*time.Hour, quiet)
			eventually(t, func() bool { return feed.times() == 1 && time.Since(checks.at()) < time.Minute })
			if up, _ := u.Available(); up == nil || up.Version != "5.2.0" {
				t.Fatalf("got %+v", up)
			}
		})
	}
}

// Due within the run, the next check comes then, not a whole interval later.
func TestUpdatesAskWhenDue(t *testing.T) {
	feed := &fakeFeed{release: release520}
	interval := 200 * time.Millisecond
	checks := &memChecks{check: &UpdateCheck{At: time.Now().Add(-interval + 50*time.Millisecond), Release: release520}}
	u := NewUpdates(feed, checks, "5.1.0", "darwin-arm64", true)
	u.SetEnabled(true)
	go u.Run(t.Context(), interval, quiet)
	eventually(t, func() bool { return feed.times() >= 1 })
}

type fakeInstaller struct {
	err        error
	progressed chan struct{}
	relaunched bool
}

func (f *fakeInstaller) Install(_ context.Context, _ string, _ domain.Download, downloaded func(int, bool)) error {
	downloaded(42, false)
	f.progressed <- struct{}{}
	<-f.progressed
	return f.err
}

func (f *fakeInstaller) Relaunch() error { f.relaunched = true; return nil }

func TestUpdatesInstall(t *testing.T) {
	r := release520
	r.Downloads = map[string]domain.Download{"darwin-arm64": {URL: "https://example/Kubernetic-5.2.0.dmg", SHA256: "ab"}}
	i := &fakeInstaller{err: errors.New("not ours"), progressed: make(chan struct{})}
	quit := make(chan struct{})
	u := NewUpdates(&fakeFeed{release: r}, nil, "v5.1.0", "darwin-arm64", true).FindInstaller(func() (UpdateInstaller, string) { return i, "" }, func() { close(quit) })
	if err := u.Install(t.Context(), quiet); err == nil {
		t.Fatal("installed before anything was found")
	}
	u.SetEnabled(true)
	go u.Run(t.Context(), time.Hour, quiet)
	eventually(t, func() bool { up, _ := u.Available(); return up != nil && up.Installable && up.Install == nil })

	phase := func() domain.UpdateInstall { up, _ := u.Available(); return *up.Install }
	for range 2 { // asked twice, it runs once
		if err := u.Install(t.Context(), quiet); err != nil {
			t.Fatal(err)
		}
	}
	<-i.progressed
	if p := phase(); p.Phase != domain.UpdateDownloading || p.Percent != 42 {
		t.Fatalf("got %+v", p)
	}
	i.progressed <- struct{}{}
	eventually(t, func() bool { return phase().Phase == domain.UpdateFailed })
	if p := phase(); p.Error != "not ours" || i.relaunched {
		t.Fatalf("got %+v, relaunched %v", p, i.relaunched)
	}

	// Failed, it can be asked again.
	i.err = nil
	if err := u.Install(t.Context(), quiet); err != nil {
		t.Fatal(err)
	}
	<-i.progressed
	i.progressed <- struct{}{}
	select {
	case <-quit:
	case <-time.After(2 * time.Second):
		t.Fatal("the app never quit")
	}
	if p := phase(); p.Phase != domain.UpdateRestarting || !i.relaunched {
		t.Fatalf("got %+v, relaunched %v", p, i.relaunched)
	}
}

func TestUpdatesNotInstallable(t *testing.T) {
	for name, sha := range map[string]string{"no installer": "ab", "no checksum": ""} {
		r := release520
		r.Downloads = map[string]domain.Download{"darwin-arm64": {URL: "https://example/a.dmg", SHA256: sha}}
		u := NewUpdates(&fakeFeed{release: r}, nil, "v5.1.0", "darwin-arm64", true)
		if sha == "" {
			u.FindInstaller(func() (UpdateInstaller, string) { return &fakeInstaller{}, "" }, func() {})
		}
		u.SetEnabled(true)
		go u.Run(t.Context(), time.Hour, quiet)
		eventually(t, func() bool { up, _ := u.Available(); return up != nil && !up.Undecided })
		if up, _ := u.Available(); up.Installable || up.Download == nil || u.Install(t.Context(), quiet) == nil {
			t.Errorf("%s: got %+v", name, up)
		}
	}
}

// Installed by a package manager, the app says so and leaves it alone. Until
// it knows, it tells of the update and offers nothing.
func TestUpdatesManaged(t *testing.T) {
	r := release520
	r.Downloads = map[string]domain.Download{"linux-amd64": {URL: "https://example/app", SHA256: "ab"}}
	answer := make(chan struct{})
	u := NewUpdates(&fakeFeed{release: r}, nil, "v5.1.0", "linux-amd64", true).FindInstaller(func() (UpdateInstaller, string) { <-answer; return nil, "Homebrew" }, func() {})
	if err := u.CheckNow(t.Context(), quiet); err != nil {
		t.Fatal(err)
	}
	if up, _ := u.Available(); up == nil || !up.Undecided || up.ManagedBy != "" || up.Download != nil || up.Installable || u.Install(t.Context(), quiet) == nil {
		t.Errorf("before it knows: got %+v", up)
	}
	close(answer)
	eventually(t, func() bool { up, _ := u.Available(); return !up.Undecided })
	if up, _ := u.Available(); up == nil || up.ManagedBy != "Homebrew" || up.Download != nil || up.Installable || u.Install(t.Context(), quiet) == nil {
		t.Errorf("got %+v", up)
	}
}

// Asked by the user, a check is made whatever the config says, and says why it failed.
func TestUpdatesCheckNow(t *testing.T) {
	feed := &fakeFeed{err: errors.New("offline")}
	u := NewUpdates(feed, nil, "5.1.0", "darwin-arm64", true)
	if err := u.CheckNow(t.Context(), quiet); err == nil {
		t.Fatal("a failed check said nothing")
	}
	feed.set(release520, nil)
	if err := u.CheckNow(t.Context(), quiet); err != nil {
		t.Fatal(err)
	}
	if up, checked := u.Available(); !checked || up == nil || up.Version != "5.2.0" {
		t.Fatalf("got %+v, %v", up, checked)
	}
	asked := feed.times()
	if err := NewUpdates(feed, nil, "dev", "darwin-arm64", true).CheckNow(t.Context(), quiet); err == nil || feed.times() != asked {
		t.Fatalf("a build from source checked: %v", err)
	}
}
