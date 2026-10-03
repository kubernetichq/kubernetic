package metrics

import (
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// GitHubSource is each organization as the GitHub API server last read it,
// by owner (app.GitHubCatalog.Latest): never a read made for the scrape.
type GitHubSource interface {
	Latest() map[string]domain.GitHubSnapshot
}

// GitHubHandler serves GET /metrics for `kubernetic-portal github`: each
// repository's pull requests as GitHub counts them. The totals are GitHub's
// own, since the repository was created, so they are counters that a restart
// doesn't reset and nothing here stores.
func GitHubHandler(source GitHubSource) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /metrics", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		_, _ = w.Write([]byte(githubText(source.Latest())))
	})
	return mux
}

func githubText(orgs map[string]domain.GitHubSnapshot) string {
	owners := slices.Sorted(maps.Keys(orgs))
	var b strings.Builder
	family := func(name, kind, help string, value func(domain.GitHubRepository) (int, bool)) {
		fmt.Fprintf(&b, "# HELP %s %s\n# TYPE %s %s\n", name, help, name, kind)
		for _, owner := range owners {
			repos := slices.SortedFunc(slices.Values(orgs[owner].Repositories), func(a, b domain.GitHubRepository) int { return strings.Compare(a.Name, b.Name) })
			for _, r := range repos {
				if v, ok := value(r); ok {
					fmt.Fprintf(&b, "%s{organization=\"%s\",repository=\"%s\"} %d\n", name, label(owner), label(r.Name), v)
				}
			}
		}
	}
	family("kubernetic_portal_github_pull_requests_open", "gauge", "Open pull requests of each repository.", func(r domain.GitHubRepository) (int, bool) {
		return r.OpenPullRequests, true
	})
	// A repository whose totals GitHub wouldn't say has no series, rather
	// than a 0 that would read as a burst of merges the day it does.
	family("kubernetic_portal_github_pull_requests_merged_total", "counter", "Pull requests each repository has merged since it was created.", func(r domain.GitHubRepository) (int, bool) {
		if r.PullRequestTotals == nil {
			return 0, false
		}
		return r.PullRequestTotals.Merged, true
	})
	family("kubernetic_portal_github_pull_requests_closed_total", "counter", "Pull requests each repository has closed without merging since it was created.", func(r domain.GitHubRepository) (int, bool) {
		if r.PullRequestTotals == nil {
			return 0, false
		}
		return r.PullRequestTotals.Closed, true
	})
	b.WriteString("# HELP kubernetic_portal_github_read_timestamp_seconds When each organization was last read from GitHub: how old the counts are.\n")
	b.WriteString("# TYPE kubernetic_portal_github_read_timestamp_seconds gauge\n")
	for _, owner := range owners {
		fmt.Fprintf(&b, "kubernetic_portal_github_read_timestamp_seconds{organization=\"%s\"} %d\n", label(owner), orgs[owner].ReadAt.Unix())
	}
	return b.String()
}
