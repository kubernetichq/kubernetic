package app

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// GitHub reads an organization from GitHub, with the one read-only token the
// GitHub API server holds.
type GitHub interface {
	// Organization is owner's repositories that aren't archived, and their
	// open pull requests.
	Organization(ctx context.Context, owner string) (domain.GitHubSnapshot, error)
}

// AccessReviewer asks Kubernetes whether a user may do something
// (SubjectAccessReview): RBAC answers every request to the GitHub API server.
type AccessReviewer interface {
	Allowed(ctx context.Context, user domain.User, verb string, ref domain.ObjectRef) (bool, error)
}

// GitHubOrganization is an organization and the namespace its repositories
// and pull requests are served in: RBAC on that namespace is who may read them.
type GitHubOrganization struct {
	Owner     string
	Namespace string
}

// githubStaleAfter is how many refreshes may fail before what the catalog
// holds is too old to pass for what GitHub has.
const githubStaleAfter = 10

// GitHubCatalog serves organizations as GitHub last had them. Run reads each
// again every interval; a request never waits on GitHub, which takes seconds
// for an organization of a hundred repositories. Nothing is stored: what it
// holds is GitHub's last answer.
//
// The answer is the same for every caller, read with the one token, so it is
// shared; who may see it is decided before a request gets here, by RBAC on the
// organization's namespace. It must never be narrowed per caller in here.
type GitHubCatalog struct {
	github   GitHub
	interval time.Duration
	orgs     []GitHubOrganization
	now      func() time.Time

	mu        sync.RWMutex
	snapshots map[string]domain.GitHubSnapshot
}

func NewGitHubCatalog(github GitHub, orgs []GitHubOrganization, interval time.Duration) *GitHubCatalog {
	return &GitHubCatalog{github: github, interval: interval, orgs: orgs, now: time.Now, snapshots: map[string]domain.GitHubSnapshot{}}
}

// Run reads every organization now and again every interval, until ctx ends.
// A read that fails is logged and what the catalog holds stays.
func (c *GitHubCatalog) Run(ctx context.Context) {
	t := time.NewTicker(c.interval)
	defer t.Stop()
	for {
		c.Refresh(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// Refresh reads every organization once.
func (c *GitHubCatalog) Refresh(ctx context.Context) {
	for _, o := range c.orgs {
		s, err := c.github.Organization(ctx, o.Owner)
		if err != nil {
			if ctx.Err() == nil {
				slog.Error("GitHub not read", "organization", o.Owner, "error", err)
			}
			continue
		}
		s.ReadAt = c.now()
		c.mu.Lock()
		c.snapshots[o.Owner] = s
		c.mu.Unlock()
	}
}

// Ready is whether every organization has been read once.
func (c *GitHubCatalog) Ready() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return len(c.snapshots) == len(c.orgs)
}

// Snapshots are the organizations served in namespace, or all of them when it
// is empty, by namespace. A namespace no organization is served in has none.
// It fails with a 503 domain error for an organization not read yet, or not
// for too long.
func (c *GitHubCatalog) Snapshots(namespace string) (map[string]domain.GitHubSnapshot, error) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	out := map[string]domain.GitHubSnapshot{}
	for _, o := range c.orgs {
		if namespace != "" && o.Namespace != namespace {
			continue
		}
		s, ok := c.snapshots[o.Owner]
		if !ok {
			return nil, domain.Unavailable("GitHub organization %s has not been read yet", o.Owner)
		}
		if age := c.now().Sub(s.ReadAt); age > githubStaleAfter*c.interval {
			return nil, domain.Unavailable("GitHub organization %s was last read %s ago", o.Owner, age.Round(time.Second))
		}
		merged := out[o.Namespace]
		merged.Repositories = append(merged.Repositories, s.Repositories...)
		merged.PullRequests = append(merged.PullRequests, s.PullRequests...)
		if s.ReadAt.After(merged.ReadAt) {
			merged.ReadAt = s.ReadAt
		}
		out[o.Namespace] = merged
	}
	return out, nil
}
