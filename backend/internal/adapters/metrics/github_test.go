package metrics

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

type githubSource map[string]domain.GitHubSnapshot

func (s githubSource) Latest() map[string]domain.GitHubSnapshot { return s }

func TestGitHubPullRequests(t *testing.T) {
	source := githubSource{
		"labs": {ReadAt: time.Unix(2000, 0), Repositories: []domain.GitHubRepository{{Owner: "labs", Name: `odd"name`}}},
		"acme": {ReadAt: time.Unix(1000, 0), Repositories: []domain.GitHubRepository{
			{Owner: "acme", Name: "web", OpenPullRequests: 2, PullRequestTotals: &domain.GitHubPullRequestTotals{Merged: 41, Closed: 3}},
			{Owner: "acme", Name: "api", PullRequestTotals: &domain.GitHubPullRequestTotals{}},
		}},
	}
	rec := httptest.NewRecorder()
	GitHubHandler(source).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	body, _ := io.ReadAll(rec.Result().Body)
	// labs' repository has no totals: GitHub wouldn't say, so no series rather than 0.
	want := `# HELP kubernetic_portal_github_pull_requests_open Open pull requests of each repository.
# TYPE kubernetic_portal_github_pull_requests_open gauge
kubernetic_portal_github_pull_requests_open{organization="acme",repository="api"} 0
kubernetic_portal_github_pull_requests_open{organization="acme",repository="web"} 2
kubernetic_portal_github_pull_requests_open{organization="labs",repository="odd\"name"} 0
# HELP kubernetic_portal_github_pull_requests_merged_total Pull requests each repository has merged since it was created.
# TYPE kubernetic_portal_github_pull_requests_merged_total counter
kubernetic_portal_github_pull_requests_merged_total{organization="acme",repository="api"} 0
kubernetic_portal_github_pull_requests_merged_total{organization="acme",repository="web"} 41
# HELP kubernetic_portal_github_pull_requests_closed_total Pull requests each repository has closed without merging since it was created.
# TYPE kubernetic_portal_github_pull_requests_closed_total counter
kubernetic_portal_github_pull_requests_closed_total{organization="acme",repository="api"} 0
kubernetic_portal_github_pull_requests_closed_total{organization="acme",repository="web"} 3
# HELP kubernetic_portal_github_read_timestamp_seconds When each organization was last read from GitHub: how old the counts are.
# TYPE kubernetic_portal_github_read_timestamp_seconds gauge
kubernetic_portal_github_read_timestamp_seconds{organization="acme"} 1000
kubernetic_portal_github_read_timestamp_seconds{organization="labs"} 2000
`
	if string(body) != want {
		t.Errorf("got\n%s\nwant\n%s", body, want)
	}
}
