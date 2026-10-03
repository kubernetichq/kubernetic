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
	// Organization is owner's repositories, archived ones too, and the open
	// pull requests of those that aren't.
	Organization(ctx context.Context, owner string) (domain.GitHubSnapshot, error)
}

// AccessReviewer asks Kubernetes whether a user may do something
// (SubjectAccessReview): RBAC answers every request to the GitHub API server.
type AccessReviewer interface {
	Allowed(ctx context.Context, user domain.ForwardedUser, verb string, ref domain.ObjectRef) (bool, error)
}

// GitHubOrganization is an organization and the namespace its repositories
// and pull requests are served in: RBAC on that namespace is who may read them.
type GitHubOrganization struct {
	Owner     string
	Namespace string
}

// GitHubCache is how fresh the catalog keeps GitHub's answer.
type GitHubCache struct {
	// TTL is how old the answer may get while someone is asking: it is read
	// again this often, in the background.
	TTL time.Duration
	// IdleAfter is how long after the last request the background reads stop.
	// The next request gets the answer as it was left and starts them again.
	IdleAfter time.Duration
	// MaxAge is how old an answer may be served at all: past it, a request
	// waits for GitHub to be read.
	MaxAge time.Duration
}

// githubReadTimeout bounds a read no request is waiting for.
const githubReadTimeout = time.Minute

// GitHubCatalog serves organizations as GitHub last had them. Nothing is
// stored: what it holds is GitHub's last answer.
//
// Reading an organization of a hundred repositories takes seconds, so a
// request doesn't wait for it: while requests keep coming, Run reads again
// every TTL. With nobody asking for IdleAfter it reads nothing. The request
// that ends the quiet is answered with what was left, however stale, and has
// it read again behind it; only an answer older than MaxAge, or none at all,
// makes a request wait.
//
// The answer is the same for every caller, read with the one token, so it is
// shared; who may see it is decided before a request gets here, by RBAC on the
// organization's namespace. It must never be narrowed per caller in here.
type GitHubCatalog struct {
	github GitHub
	cache  GitHubCache
	orgs   []GitHubOrganization
	now    func() time.Time
	// reading has one lock per organization, held while it is read: a second
	// reader waits for the first one's answer, or leaves it to it.
	reading map[string]*sync.Mutex

	mu        sync.RWMutex
	snapshots map[string]domain.GitHubSnapshot
	lastAsked time.Time
}

func NewGitHubCatalog(github GitHub, orgs []GitHubOrganization, cache GitHubCache) *GitHubCatalog {
	c := &GitHubCatalog{github: github, cache: cache, orgs: orgs, now: time.Now, reading: map[string]*sync.Mutex{}, snapshots: map[string]domain.GitHubSnapshot{}}
	for _, o := range orgs {
		c.reading[o.Owner] = &sync.Mutex{}
	}
	return c
}

// Run reads every organization once, so the first request finds an answer,
// and then again every TTL while requests keep coming, until ctx ends. While
// an organization has never been read (a token GitHub refuses), it keeps trying.
func (c *GitHubCatalog) Run(ctx context.Context) {
	c.Refresh(ctx)
	t := time.NewTicker(c.cache.TTL)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			// Until the first read succeeds nobody can ask: the pod isn't
			// ready, so the API server sends it nothing.
			if !c.Ready() || !c.idle() {
				c.Refresh(ctx)
			}
		}
	}
}

// idle is whether nobody has asked for IdleAfter.
func (c *GitHubCatalog) idle() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.lastAsked.IsZero() || c.now().Sub(c.lastAsked) > c.cache.IdleAfter
}

// Refresh reads every organization once. A read that fails is logged and
// what the catalog holds stays.
func (c *GitHubCatalog) Refresh(ctx context.Context) {
	for _, o := range c.orgs {
		lock := c.reading[o.Owner]
		lock.Lock()
		_, err := c.read(ctx, o.Owner)
		lock.Unlock()
		if err != nil && ctx.Err() == nil {
			slog.Error("GitHub not read", "organization", o.Owner, "error", err)
		}
	}
}

// read asks GitHub and keeps the answer. The caller holds the organization's lock.
func (c *GitHubCatalog) read(ctx context.Context, owner string) (domain.GitHubSnapshot, error) {
	s, err := c.github.Organization(ctx, owner)
	if err != nil {
		return domain.GitHubSnapshot{}, err
	}
	s.ReadAt = c.now()
	c.mu.Lock()
	c.snapshots[owner] = s
	c.mu.Unlock()
	return s, nil
}

// Ready is whether every organization has been read once.
func (c *GitHubCatalog) Ready() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return len(c.snapshots) == len(c.orgs)
}

// Snapshots are the organizations served in namespace, or all of them when it
// is empty, by namespace. A namespace no organization is served in has none.
// It fails with a 503 domain error when an organization has no answer young
// enough to serve and GitHub can't be read.
func (c *GitHubCatalog) Snapshots(ctx context.Context, namespace string) (map[string]domain.GitHubSnapshot, error) {
	out := map[string]domain.GitHubSnapshot{}
	for _, o := range c.orgs {
		if namespace != "" && o.Namespace != namespace {
			continue
		}
		s, err := c.organization(ctx, o.Owner)
		if err != nil {
			return nil, err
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

// Latest is each organization as it was last read, by owner, without reading
// GitHub: what a scrape of the metrics gets, which never waits. An
// organization never read, or read longer ago than MaxAge, is left out.
//
// It counts as asking: while Prometheus scrapes, Run keeps reading, so the
// metrics are never older than TTL plus a scrape.
func (c *GitHubCatalog) Latest() map[string]domain.GitHubSnapshot {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now()
	c.lastAsked = now
	out := map[string]domain.GitHubSnapshot{}
	for owner, s := range c.snapshots {
		if now.Sub(s.ReadAt) <= c.cache.MaxAge {
			out[owner] = s
		}
	}
	return out
}

func (c *GitHubCatalog) organization(ctx context.Context, owner string) (domain.GitHubSnapshot, error) {
	c.mu.Lock()
	c.lastAsked = c.now()
	s, ok := c.snapshots[owner]
	c.mu.Unlock()
	age := c.now().Sub(s.ReadAt)
	switch {
	case ok && age <= c.cache.TTL:
		return s, nil
	case ok && age <= c.cache.MaxAge:
		// Stale from a quiet spell: served as it is, and read again behind this request.
		go c.readBehind(owner)
		return s, nil
	}

	// No answer, or one too old to pass for GitHub's: this request waits.
	lock := c.reading[owner]
	lock.Lock()
	defer lock.Unlock()
	c.mu.RLock()
	s, ok = c.snapshots[owner]
	c.mu.RUnlock()
	if ok && c.now().Sub(s.ReadAt) <= c.cache.MaxAge {
		// Someone else read it while this request waited for the lock.
		return s, nil
	}
	s, err := c.read(ctx, owner)
	if err != nil {
		return domain.GitHubSnapshot{}, domain.Unavailable("GitHub organization %s: %s", owner, domain.AsError(err).Message)
	}
	return s, nil
}

// readBehind reads owner unless it is being read already.
func (c *GitHubCatalog) readBehind(owner string) {
	lock := c.reading[owner]
	if !lock.TryLock() {
		return
	}
	defer lock.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), githubReadTimeout)
	defer cancel()
	if _, err := c.read(ctx, owner); err != nil {
		slog.Error("GitHub not read", "organization", owner, "error", err)
	}
}
