// Package github reads organizations from GitHub's GraphQL API.
package github

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

const DefaultURL = "https://api.github.com/graphql"

// GitHub gives a query ten seconds and answers 502 past them, and what a
// page costs is by repository: its default branch and its pull requests'
// totals take most of it (a hundred took seven to eight seconds). So a page
// is half that, and halved again while GitHub still gives up, down to
// minPageSize: under it the page isn't what is slow.
const (
	pageSize    = 50
	minPageSize = 10
)

// Client reads with one token. It needs read access to the organization's
// repositories' metadata, pull requests and contents: a fine-grained token's
// "Metadata", "Pull requests" and "Contents". Contents is for one field, a
// repository's default branch, which is a git ref; without it that field
// comes back empty on private repositories and the rest is served.
type Client struct {
	url   string
	token func() (string, error)
	http  *http.Client

	// warned are the refusals already logged: the same ones come back with
	// every read, once a minute.
	mu     sync.Mutex
	warned map[string]bool
}

// New reads with the token that token returns, asked for on every request so
// a rotated one is picked up.
func New(url string, token func() (string, error)) *Client {
	return &Client{url: url, token: token, http: &http.Client{Timeout: 30 * time.Second}, warned: map[string]bool{}}
}

const repositoriesQuery = `
query($owner: String!, $first: Int!, $after: String) {
  organization(login: $owner) {
    repositories(first: $first, after: $after, orderBy: {field: NAME, direction: ASC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id name description url visibility isArchived createdAt pushedAt
        defaultBranchRef { name }
        primaryLanguage { name }
        repositoryTopics(first: 20) { nodes { topic { name } } }
        merged: pullRequests(states: MERGED) { totalCount }
        closed: pullRequests(states: CLOSED) { totalCount }
      }
    }
  }
}`

const pullRequestsQuery = `
query($query: String!, $first: Int!, $after: String) {
  search(query: $query, type: ISSUE, first: $first, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on PullRequest {
        id number title url isDraft createdAt updatedAt baseRefName headRefName reviewDecision
        author { login }
        repository { name }
        labels(first: 20) { nodes { name } }
        assignees(first: 20) { nodes { login } }
        reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } } } }
      }
    }
  }
}`

type pageInfo struct {
	HasNextPage bool   `json:"hasNextPage"`
	EndCursor   string `json:"endCursor"`
}

type named struct {
	Name string `json:"name"`
}

type login struct {
	Login string `json:"login"`
}

type total struct {
	TotalCount int `json:"totalCount"`
}

type repositoryNode struct {
	ID               string    `json:"id"`
	Name             string    `json:"name"`
	Description      string    `json:"description"`
	URL              string    `json:"url"`
	Visibility       string    `json:"visibility"`
	IsArchived       bool      `json:"isArchived"`
	CreatedAt        time.Time `json:"createdAt"`
	PushedAt         time.Time `json:"pushedAt"`
	DefaultBranchRef *named    `json:"defaultBranchRef"`
	PrimaryLanguage  *named    `json:"primaryLanguage"`
	RepositoryTopics struct {
		Nodes []struct {
			Topic named `json:"topic"`
		} `json:"nodes"`
	} `json:"repositoryTopics"`
	// Merged and Closed are null where the token may not read pull requests.
	Merged *total `json:"merged"`
	Closed *total `json:"closed"`
}

type pullRequestNode struct {
	ID             string    `json:"id"`
	Number         int       `json:"number"`
	Title          string    `json:"title"`
	URL            string    `json:"url"`
	IsDraft        bool      `json:"isDraft"`
	CreatedAt      time.Time `json:"createdAt"`
	UpdatedAt      time.Time `json:"updatedAt"`
	BaseRefName    string    `json:"baseRefName"`
	HeadRefName    string    `json:"headRefName"`
	ReviewDecision string    `json:"reviewDecision"`
	Author         *login    `json:"author"`
	Repository     named     `json:"repository"`
	Labels         struct {
		Nodes []named `json:"nodes"`
	} `json:"labels"`
	Assignees struct {
		Nodes []login `json:"nodes"`
	} `json:"assignees"`
	ReviewRequests struct {
		Nodes []struct {
			RequestedReviewer *login `json:"requestedReviewer"`
		} `json:"nodes"`
	} `json:"reviewRequests"`
}

// Organization implements app.GitHub.
func (c *Client) Organization(ctx context.Context, owner string) (domain.GitHubSnapshot, error) {
	var out domain.GitHubSnapshot
	first := pageSize
	after := ""
	for {
		var data struct {
			Organization *struct {
				Repositories struct {
					PageInfo pageInfo         `json:"pageInfo"`
					Nodes    []repositoryNode `json:"nodes"`
				} `json:"repositories"`
			} `json:"organization"`
		}
		refused, err := c.page(ctx, "repositories", repositoriesQuery, map[string]any{"owner": owner, "after": cursor(after)}, &first, &data)
		if err != nil {
			return out, err
		}
		if data.Organization == nil {
			if refused != nil {
				return out, domain.Unavailable("GitHub: organization %q: %s", owner, refused)
			}
			return out, domain.Unavailable("GitHub has no organization %q the token can read", owner)
		}
		for _, n := range data.Organization.Repositories.Nodes {
			// A repository the token can't read comes back empty.
			if n.ID == "" {
				continue
			}
			r := domain.GitHubRepository{
				ID: n.ID, Owner: owner, Name: n.Name, Description: n.Description, URL: n.URL, Visibility: n.Visibility, Archived: n.IsArchived,
				CreatedAt: n.CreatedAt, PushedAt: n.PushedAt,
			}
			if n.DefaultBranchRef != nil {
				r.DefaultBranch = n.DefaultBranchRef.Name
			}
			if n.PrimaryLanguage != nil {
				r.Language = n.PrimaryLanguage.Name
			}
			for _, t := range n.RepositoryTopics.Nodes {
				r.Topics = append(r.Topics, t.Topic.Name)
			}
			if n.Merged != nil && n.Closed != nil {
				r.PullRequestTotals = &domain.GitHubPullRequestTotals{Merged: n.Merged.TotalCount, Closed: n.Closed.TotalCount}
			}
			out.Repositories = append(out.Repositories, r)
		}
		p := data.Organization.Repositories.PageInfo
		if !p.HasNextPage {
			break
		}
		after = p.EndCursor
	}

	first, after = pageSize, ""
	for {
		var data struct {
			Search *struct {
				PageInfo pageInfo          `json:"pageInfo"`
				Nodes    []pullRequestNode `json:"nodes"`
			} `json:"search"`
		}
		search := fmt.Sprintf("org:%s is:pr is:open archived:false", owner)
		refused, err := c.page(ctx, "pull requests", pullRequestsQuery, map[string]any{"query": search, "after": cursor(after)}, &first, &data)
		if err != nil {
			return out, err
		}
		if data.Search == nil {
			if refused != nil {
				return out, domain.Unavailable("GitHub: pull requests of %q: %s", owner, refused)
			}
			return out, domain.Unavailable("GitHub answered no pull requests of %q", owner)
		}
		for _, n := range data.Search.Nodes {
			// A pull request the token can't read comes back empty.
			if n.ID == "" {
				continue
			}
			pr := domain.GitHubPullRequest{
				ID: n.ID, Owner: owner, Repository: n.Repository.Name, Number: n.Number, Title: n.Title, URL: n.URL, Draft: n.IsDraft,
				BaseRef: n.BaseRefName, HeadRef: n.HeadRefName, ReviewDecision: n.ReviewDecision, CreatedAt: n.CreatedAt, UpdatedAt: n.UpdatedAt,
			}
			// A deleted account's pull requests have no author.
			if n.Author != nil {
				pr.Author = n.Author.Login
			}
			for _, l := range n.Labels.Nodes {
				pr.Labels = append(pr.Labels, l.Name)
			}
			for _, a := range n.Assignees.Nodes {
				pr.Assignees = append(pr.Assignees, a.Login)
			}
			for _, r := range n.ReviewRequests.Nodes {
				if r.RequestedReviewer != nil && r.RequestedReviewer.Login != "" {
					pr.Reviewers = append(pr.Reviewers, r.RequestedReviewer.Login)
				}
			}
			out.PullRequests = append(out.PullRequests, pr)
		}
		if !data.Search.PageInfo.HasNextPage {
			break
		}
		after = data.Search.PageInfo.EndCursor
	}
	open := map[string]int{}
	for _, pr := range out.PullRequests {
		open[pr.Repository]++
	}
	for i, r := range out.Repositories {
		out.Repositories[i].OpenPullRequests = open[r.Name]
	}
	return out, nil
}

// cursor is null for the first page.
func cursor(after string) any {
	if after == "" {
		return nil
	}
	return after
}

// refusal is one thing GitHub left out of an answer, and where: a field the
// token may not read, on one repository or on all of them.
type refusal struct {
	Message string `json:"message"`
	Type    string `json:"type"`
	// Path into the answer: field names, and indexes into lists.
	Path []any `json:"path"`
}

// String is the message and where it applies: `Resource not accessible by
// personal access token (FORBIDDEN at organization.repositories.nodes[3].repositoryTopics)`.
func (r *refusal) String() string {
	var path strings.Builder
	for _, p := range r.Path {
		switch v := p.(type) {
		case string:
			if path.Len() > 0 {
				path.WriteByte('.')
			}
			path.WriteString(v)
		default:
			fmt.Fprintf(&path, "[%v]", v)
		}
	}
	var where []string
	if r.Type != "" {
		where = append(where, r.Type)
	}
	if path.Len() > 0 {
		where = append(where, "at "+path.String())
	}
	if len(where) == 0 {
		return r.Message
	}
	return r.Message + " (" + strings.Join(where, " ") + ")"
}

// gaveUp is GitHub answering 502 or 504: the query took it too long, or
// GitHub is down.
type gaveUp struct{ status string }

func (e *gaveUp) Error() string { return "GitHub answered " + e.status }

// page is query for the next *first of what. When GitHub gives up it asks
// again for half as many, and *first stays there for the pages that follow.
// The error says what was being read and how many a page, which a 502 alone
// doesn't.
func (c *Client) page(ctx context.Context, what, query string, variables map[string]any, first *int, into any) (*refusal, error) {
	for {
		variables["first"] = *first
		refused, err := c.query(ctx, query, variables, into)
		var slow *gaveUp
		if !errors.As(err, &slow) {
			return refused, err
		}
		if *first/2 < minPageSize || ctx.Err() != nil {
			return nil, domain.Unavailable("%s reading %s, %d a page", slow, what, *first)
		}
		*first /= 2
	}
}

// query fails with a 503 domain error whatever went wrong: to a caller of the
// GitHub API server, GitHub is what is unavailable. The message never holds
// the token. Only GitHub giving up is a gaveUp, for page to ask for less.
//
// GitHub answers what it can and names the rest: fields the token may not
// read come back empty, each with a refusal. Those don't fail the query (one
// repository out of reach must not hide the others). They are logged, and the
// first is returned for the caller to blame when what it needed is missing.
func (c *Client) query(ctx context.Context, query string, variables map[string]any, into any) (*refusal, error) {
	token, err := c.token()
	if err != nil {
		return nil, domain.Unavailable("GitHub token: %s", err)
	}
	body, err := json.Marshal(map[string]any{"query": query, "variables": variables})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.url, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "kubernetic-portal")
	res, err := c.http.Do(req)
	if err != nil {
		return nil, domain.Unavailable("GitHub: %s", err)
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 32<<20))
	if err != nil {
		return nil, domain.Unavailable("GitHub: %s", err)
	}
	if res.StatusCode == http.StatusUnauthorized {
		return nil, domain.Unavailable("GitHub answered %s: the token is wrong, expired or revoked", res.Status)
	}
	if res.StatusCode == http.StatusBadGateway || res.StatusCode == http.StatusGatewayTimeout {
		return nil, &gaveUp{status: res.Status}
	}
	if res.StatusCode != http.StatusOK {
		return nil, domain.Unavailable("GitHub answered %s", res.Status)
	}
	var envelope struct {
		Data   json.RawMessage `json:"data"`
		Errors []refusal       `json:"errors"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return nil, domain.Unavailable("GitHub: %s", err)
	}
	var first *refusal
	if len(envelope.Errors) > 0 {
		first = &envelope.Errors[0]
	}
	if len(envelope.Data) == 0 || string(envelope.Data) == "null" {
		if first != nil {
			return nil, domain.Unavailable("GitHub: %s", first)
		}
		return nil, domain.Unavailable("GitHub answered nothing")
	}
	if first != nil {
		c.warn(len(envelope.Errors), first)
	}
	if err := json.Unmarshal(envelope.Data, into); err != nil {
		return nil, domain.Unavailable("GitHub: %s", err)
	}
	return first, nil
}

// warn logs what GitHub left out, once: the same refusals come back with
// every read, and saying so each minute buries the rest of the log.
func (c *Client) warn(refusals int, first *refusal) {
	key := fmt.Sprintf("%d %s", refusals, first)
	c.mu.Lock()
	seen := c.warned[key]
	// Bounded, should what GitHub refuses keep changing.
	if !seen && len(c.warned) < 100 {
		c.warned[key] = true
	}
	c.mu.Unlock()
	if !seen {
		slog.Warn("GitHub left part of its answer out (said once)", "refusals", refusals, "first", first.String())
	}
}
