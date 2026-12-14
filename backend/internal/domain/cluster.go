package domain

import (
	"fmt"
	"strings"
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
	// ResourceTypes are the types it serves outside Kubernetes' core groups
	// (those without a dot: core, apps, batch, …), as kubectl names
	// (`applications.argoproj.io`), sorted. Nil when discovery failed.
	ResourceTypes []string
}

// IsCoreGroup is whether every cluster serves the API group: Kubernetes' own
// groups without a dot (core, apps, batch, autoscaling, policy).
func IsCoreGroup(group string) bool {
	return !strings.Contains(group, ".")
}

// ClusterPhases are the phases ClusterStatus gives a cluster.
var ClusterPhases = []string{"Ready", "Degraded", "Unreachable"}

// ClusterStatus is the status of a `Cluster` after a probe, given the one it
// had. Ready answers and has every node Ready; Degraded answers with some
// node NotReady; Unreachable doesn't answer, and keeps what was last known,
// its heartbeat included: the heartbeat is the last time it answered. Keys set
// to nil are removed by a merge patch. `resourceTypes` is what the UI shows or
// hides a tool's screens by; a cluster whose discovery fails keeps the last.
// `reason` is LoginRequired while the caller's login to it has expired, which
// signing in again fixes: run locally, the UI asks for it before its first screen.
// It is ClusterLimitExceeded while it is registered past what the installation
// may reach (its free allowance, or a license's), and never reached.
func ClusterStatus(previous map[string]any, probe ClusterProbe, probeErr error, now time.Time) map[string]any {
	if probeErr != nil {
		st := map[string]any{"phase": "Unreachable", "message": probeErr.Error(), "reason": nil}
		if e := AsError(probeErr); e.Reason == "LoginRequired" || e.Reason == ReasonClusterLimitExceeded {
			st["reason"] = e.Reason
		}
		for _, k := range []string{"kubernetesVersion", "nodeCount", "podCount", "lastHeartbeat", "resourceTypes"} {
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
		"reason":            nil,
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
	if probe.ResourceTypes != nil {
		st["resourceTypes"] = probe.ResourceTypes
	}
	return st
}
