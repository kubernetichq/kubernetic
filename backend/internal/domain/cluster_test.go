package domain

import (
	"errors"
	"reflect"
	"testing"
	"time"
)

func TestClusterStatus(t *testing.T) {
	now := time.Date(2026, 9, 23, 10, 0, 0, 0, time.UTC)
	n := func(i int) *int { return &i }
	argo := []string{"applications.argoproj.io"}
	previous := map[string]any{"phase": "Ready", "kubernetesVersion": "v1.33.1", "nodeCount": 3, "lastHeartbeat": "2026-09-23T09:59:30Z", "resourceTypes": argo}

	tests := []struct {
		name  string
		probe ClusterProbe
		err   error
		want  map[string]any
	}{
		{
			"answers, every node Ready",
			ClusterProbe{Version: "v1.33.2", Nodes: n(3), NotReadyNodes: n(0), Pods: n(87), ResourceTypes: []string{}},
			nil,
			map[string]any{"phase": "Ready", "kubernetesVersion": "v1.33.2", "nodeCount": 3, "podCount": 87, "lastHeartbeat": "2026-09-23T10:00:00Z", "message": nil, "reason": nil, "resourceTypes": []string{}},
		},
		{
			// Left out of the patch, the last known types stay.
			"answers, discovery fails",
			ClusterProbe{Version: "v1.33.2"},
			nil,
			map[string]any{"phase": "Ready", "kubernetesVersion": "v1.33.2", "lastHeartbeat": "2026-09-23T10:00:00Z", "message": nil, "reason": nil},
		},
		{
			"answers, a node NotReady",
			ClusterProbe{Version: "v1.33.2", Nodes: n(3), NotReadyNodes: n(1)},
			nil,
			map[string]any{"phase": "Degraded", "kubernetesVersion": "v1.33.2", "nodeCount": 3, "lastHeartbeat": "2026-09-23T10:00:00Z", "message": "1 of 3 nodes are NotReady", "reason": nil},
		},
		{
			"answers, nodes not listable",
			ClusterProbe{Version: "v1.33.2"},
			nil,
			map[string]any{"phase": "Ready", "kubernetesVersion": "v1.33.2", "lastHeartbeat": "2026-09-23T10:00:00Z", "message": nil, "reason": nil},
		},
		{
			"doesn't answer: keeps what was last known",
			ClusterProbe{},
			errors.New("dial tcp: i/o timeout"),
			map[string]any{"phase": "Unreachable", "message": "dial tcp: i/o timeout", "reason": nil, "kubernetesVersion": "v1.33.1", "nodeCount": 3, "lastHeartbeat": "2026-09-23T09:59:30Z", "resourceTypes": argo},
		},
		{
			// Signing in again fixes it: the reason says so.
			"login expired",
			ClusterProbe{},
			LoginRequired("dev", "your login to cluster dev has expired"),
			map[string]any{"phase": "Unreachable", "message": "your login to cluster dev has expired", "reason": "LoginRequired", "kubernetesVersion": "v1.33.1", "nodeCount": 3, "lastHeartbeat": "2026-09-23T09:59:30Z", "resourceTypes": argo},
		},
		{
			// Registered past the installation's allowance: never reached, and said why.
			"past the allowance",
			ClusterProbe{},
			ClusterLimitExceeded("cluster dev is not reached"),
			map[string]any{"phase": "Unreachable", "message": "cluster dev is not reached", "reason": "ClusterLimitExceeded", "kubernetesVersion": "v1.33.1", "nodeCount": 3, "lastHeartbeat": "2026-09-23T09:59:30Z", "resourceTypes": argo},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := ClusterStatus(previous, tt.probe, tt.err, now); !reflect.DeepEqual(got, tt.want) {
				t.Fatalf("got  %v\nwant %v", got, tt.want)
			}
		})
	}
}
