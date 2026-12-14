package domain

// License is what an installation on a cluster (oidc mode) may reach, and
// how much of it is used. Run locally, nothing is licensed and there is none.
type License struct {
	// Free is true while it runs without a license key, on the free allowance.
	Free     bool
	Clusters ClusterAllowance
}

// ClusterAllowance is how many clusters an installation may reach, the hub's
// own included, against how many are registered with it. Past Limit, the
// oldest registered are reached, the hub's own first.
type ClusterAllowance struct {
	Limit      int
	Registered int
}
