package github

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// serve answers the repositories query with repositories and the pull
// requests query with pullRequests, each a GraphQL response body.
func serve(t *testing.T, status int, repositories, pullRequests string) *Client {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer t0ken" {
			t.Errorf("Authorization = %q", r.Header.Get("Authorization"))
		}
		var body struct {
			Query string `json:"query"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.WriteHeader(status)
		if strings.Contains(body.Query, "organization(") {
			_, _ = w.Write([]byte(repositories))
			return
		}
		_, _ = w.Write([]byte(pullRequests))
	}))
	t.Cleanup(srv.Close)
	return New(srv.URL, func() (string, error) { return "t0ken", nil })
}

const (
	twoRepositories = `{"data":{"organization":{"repositories":{"pageInfo":{"hasNextPage":false},"nodes":[
		{"id":"R_1","name":"web","visibility":"PRIVATE","defaultBranchRef":{"name":"main"},"repositoryTopics":{"nodes":[{"topic":{"name":"shop"}}]},"merged":{"totalCount":41},"closed":{"totalCount":3}},
		{"id":"R_2","name":"api","visibility":"PUBLIC","isArchived":true}]}}}}`
	onePullRequest = `{"data":{"search":{"pageInfo":{"hasNextPage":false},"nodes":[
		{"id":"PR_1","number":7,"title":"Fix","repository":{"name":"web"},"author":{"login":"sam"},
		 "assignees":{"nodes":[{"login":"alex"}]},"reviewRequests":{"nodes":[{"requestedReviewer":{"login":"jordan"}},{"requestedReviewer":{}}]}}]}}}`
)

func TestOrganization(t *testing.T) {
	s, err := serve(t, 200, twoRepositories, onePullRequest).Organization(context.Background(), "acme")
	if err != nil {
		t.Fatal(err)
	}
	if len(s.Repositories) != 2 || s.Repositories[0].DefaultBranch != "main" || s.Repositories[0].Topics[0] != "shop" || s.Repositories[0].OpenPullRequests != 1 || s.Repositories[1].OpenPullRequests != 0 || s.Repositories[0].Archived || !s.Repositories[1].Archived {
		t.Fatalf("repositories = %+v", s.Repositories)
	}
	// GitHub's own counts; none where it left them out.
	if totals := s.Repositories[0].PullRequestTotals; totals == nil || totals.Merged != 41 || totals.Closed != 3 || s.Repositories[1].PullRequestTotals != nil {
		t.Fatalf("pull request totals = %+v, %+v", totals, s.Repositories[1].PullRequestTotals)
	}
	pr := s.PullRequests[0]
	// A review requested from a team has no login.
	if len(s.PullRequests) != 1 || pr.Author != "sam" || pr.Assignees[0] != "alex" || len(pr.Reviewers) != 1 || pr.Reviewers[0] != "jordan" {
		t.Fatalf("pull requests = %+v", s.PullRequests)
	}
}

// GitHub gives a query ten seconds, then answers 502: a page too slow is
// asked for again at half the size, and the pages after it stay there.
func TestOrganizationWhenGitHubGivesUp(t *testing.T) {
	for _, tc := range []struct {
		name string
		// slow is the smallest page of repositories GitHub gives up on.
		slow int
		// asked are the page sizes of the repositories queries, in order.
		asked []int
		want  string
	}{
		{name: "a page too slow is halved", slow: 30, asked: []int{50, 25, 25}},
		{name: "down to the least, then it fails saying what was read", slow: 1, asked: []int{50, 25, 12}, want: "GitHub answered 502 Bad Gateway reading repositories, 12 a page"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var asked []int
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var body struct {
					Query     string `json:"query"`
					Variables struct {
						First int     `json:"first"`
						After *string `json:"after"`
					} `json:"variables"`
				}
				_ = json.NewDecoder(r.Body).Decode(&body)
				if !strings.Contains(body.Query, "organization(") {
					_, _ = w.Write([]byte(onePullRequest))
					return
				}
				asked = append(asked, body.Variables.First)
				switch {
				case body.Variables.First >= tc.slow:
					w.WriteHeader(http.StatusBadGateway)
				case body.Variables.After == nil:
					_, _ = w.Write([]byte(`{"data":{"organization":{"repositories":{"pageInfo":{"hasNextPage":true,"endCursor":"c1"},"nodes":[{"id":"R_1","name":"web"}]}}}}`))
				default:
					_, _ = w.Write([]byte(`{"data":{"organization":{"repositories":{"pageInfo":{"hasNextPage":false},"nodes":[{"id":"R_2","name":"api"}]}}}}`))
				}
			}))
			t.Cleanup(srv.Close)
			s, err := New(srv.URL, func() (string, error) { return "t0ken", nil }).Organization(context.Background(), "acme")
			if !slices.Equal(asked, tc.asked) {
				t.Fatalf("asked for pages of %v, want %v", asked, tc.asked)
			}
			if tc.want == "" {
				if err != nil || len(s.Repositories) != 2 || len(s.PullRequests) != 1 {
					t.Fatalf("%+v, %v, want both pages of repositories and the pull request", s, err)
				}
				return
			}
			if domain.StatusOf(err) != 503 || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("err = %v, want a 503 saying %q", err, tc.want)
			}
		})
	}
}

func TestOrganizationWhenTheTokenIsRefused(t *testing.T) {
	forbidden := func(path string) string {
		return `"errors":[{"type":"FORBIDDEN","path":` + path + `,"message":"Resource not accessible by personal access token"}]`
	}
	for _, tc := range []struct {
		name                       string
		status                     int
		repositories, pullRequests string
		// want is in the error; empty: it succeeds, with what GitHub did answer.
		want string
	}{
		{
			name: "one repository out of reach: the others are served", status: 200,
			repositories: `{"data":{"organization":{"repositories":{"pageInfo":{"hasNextPage":false},"nodes":[{"id":"R_1","name":"web"},null]}}},` + forbidden(`["organization","repositories","nodes",1]`) + `}`,
			pullRequests: onePullRequest,
		},
		{
			name: "the organization itself: the error says where", status: 200,
			repositories: `{"data":{"organization":null},` + forbidden(`["organization"]`) + `}`,
			pullRequests: onePullRequest,
			want:         `organization "acme": Resource not accessible by personal access token (FORBIDDEN at organization)`,
		},
		{
			name: "pull requests: the error says where", status: 200,
			repositories: twoRepositories,
			pullRequests: `{"data":{"search":null},` + forbidden(`["search"]`) + `}`,
			want:         `pull requests of "acme": Resource not accessible by personal access token (FORBIDDEN at search)`,
		},
		{
			name: "no answer at all", status: 200,
			repositories: `{"data":null,` + forbidden(`["organization","repositories","nodes",0,"repositoryTopics"]`) + `}`,
			want:         "at organization.repositories.nodes[0].repositoryTopics",
		},
		{name: "a token GitHub doesn't know", status: 401, repositories: `{"message":"Bad credentials"}`, want: "the token is wrong, expired or revoked"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, err := serve(t, tc.status, tc.repositories, tc.pullRequests).Organization(context.Background(), "acme")
			if tc.want == "" {
				if err != nil || len(s.Repositories) != 1 || len(s.PullRequests) != 1 {
					t.Fatalf("%+v, %v, want the repository and pull request GitHub answered", s, err)
				}
				return
			}
			if domain.StatusOf(err) != 503 || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("err = %v, want a 503 naming %q", err, tc.want)
			}
			if strings.Contains(err.Error(), "t0ken") {
				t.Fatalf("err = %v: it must never hold the token", err)
			}
		})
	}
}
