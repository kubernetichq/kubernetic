// Package github reads organizations from GitHub's GraphQL API.
package github

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

const DefaultURL = "https://api.github.com/graphql"

// Client reads with one token. It needs read access to the organization's
// repositories' metadata and pull requests, nothing else.
type Client struct {
	url   string
	token func() (string, error)
	http  *http.Client
}

// New reads with the token that token returns, asked for on every request so
// a rotated one is picked up.
func New(url string, token func() (string, error)) *Client {
	return &Client{url: url, token: token, http: &http.Client{Timeout: 30 * time.Second}}
}

const repositoriesQuery = `
query($owner: String!, $after: String) {
  organization(login: $owner) {
    repositories(first: 100, after: $after, isArchived: false, orderBy: {field: NAME, direction: ASC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id name description url visibility createdAt pushedAt
        defaultBranchRef { name }
        primaryLanguage { name }
        repositoryTopics(first: 20) { nodes { topic { name } } }
      }
    }
  }
}`

const pullRequestsQuery = `
query($query: String!, $after: String) {
  search(query: $query, type: ISSUE, first: 100, after: $after) {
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

type repositoryNode struct {
	ID               string    `json:"id"`
	Name             string    `json:"name"`
	Description      string    `json:"description"`
	URL              string    `json:"url"`
	Visibility       string    `json:"visibility"`
	CreatedAt        time.Time `json:"createdAt"`
	PushedAt         time.Time `json:"pushedAt"`
	DefaultBranchRef *named    `json:"defaultBranchRef"`
	PrimaryLanguage  *named    `json:"primaryLanguage"`
	RepositoryTopics struct {
		Nodes []struct {
			Topic named `json:"topic"`
		} `json:"nodes"`
	} `json:"repositoryTopics"`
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
		if err := c.query(ctx, repositoriesQuery, map[string]any{"owner": owner, "after": cursor(after)}, &data); err != nil {
			return out, err
		}
		if data.Organization == nil {
			return out, domain.Unavailable("GitHub has no organization %q the token can read", owner)
		}
		for _, n := range data.Organization.Repositories.Nodes {
			r := domain.GitHubRepository{
				ID: n.ID, Owner: owner, Name: n.Name, Description: n.Description, URL: n.URL, Visibility: n.Visibility,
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
			out.Repositories = append(out.Repositories, r)
		}
		p := data.Organization.Repositories.PageInfo
		if !p.HasNextPage {
			break
		}
		after = p.EndCursor
	}

	after = ""
	for {
		var data struct {
			Search struct {
				PageInfo pageInfo          `json:"pageInfo"`
				Nodes    []pullRequestNode `json:"nodes"`
			} `json:"search"`
		}
		search := fmt.Sprintf("org:%s is:pr is:open archived:false", owner)
		if err := c.query(ctx, pullRequestsQuery, map[string]any{"query": search, "after": cursor(after)}, &data); err != nil {
			return out, err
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

// query fails with a 503 domain error whatever went wrong: to a caller of the
// GitHub API server, GitHub is what is unavailable. The message never holds
// the token.
func (c *Client) query(ctx context.Context, query string, variables map[string]any, into any) error {
	token, err := c.token()
	if err != nil {
		return domain.Unavailable("GitHub token: %s", err)
	}
	body, err := json.Marshal(map[string]any{"query": query, "variables": variables})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.url, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "kubernetic-portal")
	res, err := c.http.Do(req)
	if err != nil {
		return domain.Unavailable("GitHub: %s", err)
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 32<<20))
	if err != nil {
		return domain.Unavailable("GitHub: %s", err)
	}
	if res.StatusCode != http.StatusOK {
		return domain.Unavailable("GitHub answered %s", res.Status)
	}
	var envelope struct {
		Data   json.RawMessage `json:"data"`
		Errors []struct {
			Message string `json:"message"`
		} `json:"errors"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return domain.Unavailable("GitHub: %s", err)
	}
	if len(envelope.Errors) > 0 {
		return domain.Unavailable("GitHub: %s", envelope.Errors[0].Message)
	}
	if err := json.Unmarshal(envelope.Data, into); err != nil {
		return domain.Unavailable("GitHub: %s", err)
	}
	return nil
}
