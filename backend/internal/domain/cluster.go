package domain

import (
	"fmt"
	"time"
)

// ClusterProbe is what a quick look at a cluster's API server finds.
type ClusterProbe struct {
	Version string
	// Nodes and NotReadyNodes are nil when the caller may not list nodes.
	Nodes         *int
	NotReadyNodes *int
	// Pods is nil when the caller may not list pods.
	Pods *int
}

// ClusterStatus is the status of a `Cluster` after a probe, given the one it
// had. Ready answers and has every node Ready; Degraded answers with some
// node NotReady; Unreachable doesn't answer, and keeps what was last known,
// its heartbeat included: the heartbeat is the last time it answered. Keys set
// to nil are removed by a merge patch.
func ClusterStatus(previous map[string]any, probe ClusterProbe, probeErr error, now time.Time) map[string]any {
	if probeErr != nil {
		st := map[string]any{"phase": "Unreachable", "message": probeErr.Error()}
		for _, k := range []string{"kubernetesVersion", "nodeCount", "podCount", "lastHeartbeat"} {
			if v, ok := previous[k]; ok {
				st[k] = v
			}
		}
		return st
	}
	st := map[string]any{
		"phase":             "Ready",
		"kubernetesVersion": probe.Version,
		"lastHeartbeat":     now.UTC().Format(time.RFC3339),
		"message":           nil,
	}
	if probe.Nodes != nil {
		st["nodeCount"] = *probe.Nodes
		if n := probe.NotReadyNodes; n != nil && *n > 0 {
			st["phase"] = "Degraded"
			st["message"] = fmt.Sprintf("%d of %d nodes are NotReady", *n, *probe.Nodes)
		}
	}
	if probe.Pods != nil {
		st["podCount"] = *probe.Pods
	}
	return st
}
