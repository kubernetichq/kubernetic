// Package metrics publishes the IDP's own metrics for Prometheus: what its
// controllers last found, never anything a user's request returned.
package metrics

import (
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"
	"sync"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// Registry holds the latest of each metric and serves them in Prometheus'
// text format. It outlives config reloads, so a scrape between two
// controllers' passes still finds the last one's.
type Registry struct {
	mu     sync.Mutex
	phases map[string]string
}

func NewRegistry() *Registry {
	return &Registry{phases: map[string]string{}}
}

// SetClusterPhases replaces every cluster's phase (app.ClusterPhases).
func (r *Registry) SetClusterPhases(phases map[string]string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.phases = maps.Clone(phases)
}

// Handler serves GET /metrics.
func (r *Registry) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /metrics", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		_, _ = w.Write([]byte(r.text()))
	})
	return mux
}

// text is the exposition: a state set, one series per cluster and phase,
// 1 for the phase it is in and 0 for the others, so `sum(…{phase="Ready"})`
// counts the Ready ones.
func (r *Registry) text() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	var b strings.Builder
	b.WriteString("# HELP kubernetic_portal_cluster_phase Phase the cluster status controller last found each registered Cluster in: 1 for its phase, 0 for the others.\n")
	b.WriteString("# TYPE kubernetic_portal_cluster_phase gauge\n")
	for _, cluster := range slices.Sorted(maps.Keys(r.phases)) {
		for _, phase := range domain.ClusterPhases {
			v := 0
			if r.phases[cluster] == phase {
				v = 1
			}
			fmt.Fprintf(&b, "kubernetic_portal_cluster_phase{cluster=\"%s\",phase=\"%s\"} %d\n", label(cluster), phase, v)
		}
	}
	return b.String()
}

// label escapes a label value as the text format wants.
var label = strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`).Replace
