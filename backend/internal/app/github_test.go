package app

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

type fakeGitHub struct {
	reads map[string]int
	err   error
}

func (f *fakeGitHub) Organization(_ context.Context, owner string) (domain.GitHubSnapshot, error) {
	if f.err != nil {
		return domain.GitHubSnapshot{}, f.err
	}
	f.reads[owner]++
	return domain.GitHubSnapshot{Repositories: []domain.GitHubRepository{{Owner: owner, Name: "repo"}}}, nil
}

func TestGitHubCatalogServesTheLastRead(t *testing.T) {
	gh := &fakeGitHub{reads: map[string]int{}}
	c := NewGitHubCatalog(gh, []GitHubOrganization{{Owner: "acme", Namespace: "github"}, {Owner: "labs", Namespace: "labs"}}, time.Minute)
	now := time.Unix(1_000, 0)
	c.now = func() time.Time { return now }
	ctx := context.Background()

	if _, err := c.Snapshots("github"); domain.StatusOf(err) != 503 || c.Ready() {
		t.Fatalf("before the first read: %v, ready %v, want a 503 and not ready", err, c.Ready())
	}

	c.Refresh(ctx)
	if !c.Ready() {
		t.Fatal("after the first read: want ready")
	}
	for range 3 {
		if _, err := c.Snapshots("github"); err != nil {
			t.Fatal(err)
		}
	}
	if gh.reads["acme"] != 1 || gh.reads["labs"] != 1 {
		t.Fatalf("reads = %v: a request must never read GitHub", gh.reads)
	}
	all, err := c.Snapshots("")
	if err != nil || len(all) != 2 || all["labs"].Repositories[0].Owner != "labs" {
		t.Fatalf("every namespace: %v, %v, want one snapshot per namespace, each its organization's", all, err)
	}
	if none, err := c.Snapshots("elsewhere"); err != nil || len(none) != 0 {
		t.Fatalf("a namespace no organization is served in: %v, %v, want nothing", none, err)
	}

	// GitHub is down: the last answer keeps being served, until it is too old to pass for GitHub's.
	gh.err = errors.New("rate limited")
	now = now.Add(5 * time.Minute)
	c.Refresh(ctx)
	if _, err := c.Snapshots("github"); err != nil {
		t.Fatalf("a failed refresh: %v, want the last read", err)
	}
	now = now.Add(6 * time.Minute)
	if _, err := c.Snapshots("github"); domain.StatusOf(err) != 503 {
		t.Fatalf("not read for eleven intervals: %v, want a 503", err)
	}
}
