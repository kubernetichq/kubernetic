//go:build !oss

package main

import (
	"github.com/harbur/kubernetic-portal/backend/ee/remote"
	"github.com/harbur/kubernetic-portal/backend/internal/adapters/kube"
	"github.com/harbur/kubernetic-portal/backend/internal/app"
)

// The one place the core links ee/ (under ee/LICENSE): an installation on a
// cluster reaches clusters other than the hub through it. Built with
// `-tags oss`, the binary has no ee/ code and reaches the hub alone: fewer
// clusters than the free allowance, never more.
func init() {
	reachOthers = func(hub string, hubAPI app.ClusterAPI) kube.Remote { return remote.New(hub, hubAPI) }
}
