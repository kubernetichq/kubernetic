package app

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

type fakeGitHub struct {
	mu    sync.Mutex
	reads map[string]int
	err   error
	// read receives after every read, when set: how a test waits for one made behind a request.
	read chan string
}

func (f *fakeGitHub) Organization(_ context.Context, owner string) (domain.GitHubSnapshot, error) {
	f.mu.Lock()
	err := f.err
	if err == nil {
		f.reads[owner]++
	}
	n := f.reads[owner]
	f.mu.Unlock()
	if f.read != nil {
		defer func() { f.read <- owner }()
	}
	if err != nil {
		return domain.GitHubSnapshot{}, err
	}
	return domain.GitHubSnapshot{Repositories: []domain.GitHubRepository{{Owner: owner, Name: "repo", OpenPullRequests: n}}}, nil
}

func (f *fakeGitHub) count(owner string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.reads[owner]
}

func (f *fakeGitHub) fail(err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.err = err
}

var testCache = GitHubCache{TTL: time.Minute, IdleAfter: 5 * time.Minute, MaxAge: 24 * time.Hour}

func newTestCatalog(gh GitHub, orgs ...GitHubOrganization) (*GitHubCatalog, *time.Time) {
	c := NewGitHubCatalog(gh, orgs, testCache)
	now := time.Unix(1_000_000, 0)
	c.now = func() time.Time { return now }
	return c, &now
}

func TestGitHubCatalogServesTheLastRead(t *testing.T) {
	gh := &fakeGitHub{reads: map[string]int{}}
	c, _ := newTestCatalog(gh, GitHubOrganization{Owner: "acme", Namespace: "github"}, GitHubOrganization{Owner: "labs", Namespace: "labs"})
	ctx := context.Background()

	c.Refresh(ctx)
	if !c.Ready() {
		t.Fatal("after the first read: want ready")
	}
	for range 3 {
		if _, err := c.Snapshots(ctx, "github"); err != nil {
			t.Fatal(err)
		}
	}
	if gh.count("acme") != 1 || gh.count("labs") != 1 {
		t.Fatalf("reads = %v: a request for a fresh answer must not read GitHub", gh.reads)
	}
	all, err := c.Snapshots(ctx, "")
	if err != nil || len(all) != 2 || all["labs"].Repositories[0].Owner != "labs" {
		t.Fatalf("every namespace: %v, %v, want one snapshot per namespace, each its organization's", all, err)
	}
	if none, err := c.Snapshots(ctx, "elsewhere"); err != nil || len(none) != 0 {
		t.Fatalf("a namespace no organization is served in: %v, %v, want nothing", none, err)
	}
}

func TestGitHubCatalogReadsOnlyWhileAsked(t *testing.T) {
	gh := &fakeGitHub{reads: map[string]int{}}
	c, now := newTestCatalog(gh, GitHubOrganization{Owner: "acme", Namespace: "github"})
	ctx := context.Background()
	c.Refresh(ctx)

	if !c.idle() {
		t.Fatal("nobody has asked yet: want idle, so Run reads nothing")
	}
	if _, err := c.Snapshots(ctx, ""); err != nil {
		t.Fatal(err)
	}
	*now = now.Add(4 * time.Minute)
	if c.idle() {
		t.Fatal("asked four minutes ago: want Run to keep reading")
	}
	*now = now.Add(2 * time.Minute)
	if !c.idle() {
		t.Fatal("asked six minutes ago: want idle")
	}
}

// A scrape of the metrics gets what was last read, never reads GitHub
// itself, and keeps Run reading as a request does.
func TestGitHubCatalogLatest(t *testing.T) {
	gh := &fakeGitHub{reads: map[string]int{}}
	c, now := newTestCatalog(gh, GitHubOrganization{Owner: "acme", Namespace: "github"}, GitHubOrganization{Owner: "labs", Namespace: "labs"})
	if got := c.Latest(); len(got) != 0 {
		t.Fatalf("before any read: %v, want nothing", got)
	}
	c.Refresh(context.Background())

	*now = now.Add(3 * time.Hour)
	if !c.idle() {
		t.Fatal("nobody asked for three hours: want idle")
	}
	got := c.Latest()
	if len(got) != 2 || got["acme"].Repositories[0].Owner != "acme" || got["labs"].ReadAt.IsZero() {
		t.Fatalf("after three quiet hours: %v, want both organizations as they were left", got)
	}
	if gh.count("acme") != 1 || gh.count("labs") != 1 {
		t.Fatalf("reads = %v: a scrape must not read GitHub", gh.reads)
	}
	if c.idle() {
		t.Fatal("just scraped: want Run to keep reading")
	}

	*now = now.Add(25 * time.Hour)
	if got := c.Latest(); len(got) != 0 {
		t.Fatalf("read over a day ago: %v, want nothing that old", got)
	}
}

// A pod whose first read fails isn't ready, so no request reaches it to start
// the reads again: Run has to keep trying by itself.
func TestGitHubCatalogKeepsTryingUntilFirstRead(t *testing.T) {
	gh := &fakeGitHub{reads: map[string]int{}, err: errors.New("resource not accessible by personal access token"), read: make(chan string, 8)}
	c := NewGitHubCatalog(gh, []GitHubOrganization{{Owner: "acme", Namespace: "github"}}, GitHubCache{TTL: 10 * time.Millisecond, IdleAfter: time.Minute, MaxAge: time.Hour})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go c.Run(ctx)

	<-gh.read
	if c.Ready() {
		t.Fatal("after a failed first read: want not ready")
	}
	gh.fail(nil)
	deadline := time.After(5 * time.Second)
	for !c.Ready() {
		select {
		case <-gh.read:
		case <-deadline:
			t.Fatal("the token works now: want Run to have read GitHub again, with nobody asking")
		}
	}
}

func TestGitHubCatalogAfterAQuietSpell(t *testing.T) {
	gh := &fakeGitHub{reads: map[string]int{}}
	c, now := newTestCatalog(gh, GitHubOrganization{Owner: "acme", Namespace: "github"})
	ctx := context.Background()
	c.Refresh(ctx)
	gh.read = make(chan string, 1)

	// Stale, but under a day: answered at once with what was left, and read again behind the request.
	*now = now.Add(3 * time.Hour)
	got, err := c.Snapshots(ctx, "")
	if err != nil || got["github"].Repositories[0].OpenPullRequests != 1 {
		t.Fatalf("after three quiet hours: %v, %v, want the first read's answer", got, err)
	}
	select {
	case <-gh.read:
	case <-time.After(5 * time.Second):
		t.Fatal("after three quiet hours: want GitHub read again behind the request")
	}
	if got, _ := c.Snapshots(ctx, ""); got["github"].Repositories[0].OpenPullRequests != 2 {
		t.Fatalf("the next request: %v, want the second read's answer", got)
	}

	// Over a day old: the request waits for the read.
	*now = now.Add(25 * time.Hour)
	got, err = c.Snapshots(ctx, "")
	<-gh.read
	if err != nil || got["github"].Repositories[0].OpenPullRequests != 3 {
		t.Fatalf("after a quiet day: %v, %v, want a fresh read's answer", got, err)
	}

	// And when GitHub can't be read then, it has no answer to pass off as GitHub's.
	*now = now.Add(25 * time.Hour)
	gh.fail(errors.New("rate limited"))
	_, err = c.Snapshots(ctx, "")
	<-gh.read
	if domain.StatusOf(err) != 503 {
		t.Fatalf("after a quiet day, GitHub down: %v, want a 503", err)
	}
}
