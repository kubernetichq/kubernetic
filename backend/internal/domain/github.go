package domain

import "time"

// GitHubRepository is a repository of an organization, as GitHub has it now.
type GitHubRepository struct {
	// ID is GitHub's node ID, stable across renames.
	ID            string
	Owner         string
	Name          string
	Description   string
	URL           string
	Visibility    string
	Archived      bool
	DefaultBranch string
	Language      string
	Topics        []string
	CreatedAt     time.Time
	PushedAt      time.Time
	// OpenPullRequests counts its open pull requests.
	OpenPullRequests int
	// PullRequestTotals counts every pull request it ever closed; nil where
	// GitHub wouldn't say (a token that may not read its pull requests).
	PullRequestTotals *GitHubPullRequestTotals
}

// GitHubPullRequestTotals are a repository's pull requests that are no longer
// open, since it was created: counts that only grow.
type GitHubPullRequestTotals struct {
	Merged int
	// Closed are those closed without merging.
	Closed int
}

// GitHubPullRequest is an open pull request.
type GitHubPullRequest struct {
	ID         string
	Owner      string
	Repository string
	Number     int
	Title      string
	URL        string
	Draft      bool
	Author     string
	BaseRef    string
	HeadRef    string
	Labels     []string
	// Assignees and Reviewers are logins: who it is assigned to, and whose
	// review it requests. A review requested from a team has no login and is
	// in neither.
	Assignees []string
	Reviewers []string
	// ReviewDecision is APPROVED, CHANGES_REQUESTED or REVIEW_REQUIRED; empty
	// where the repository requires no review.
	ReviewDecision string
	CreatedAt      time.Time
	UpdatedAt      time.Time
}

// GitHubSnapshot is what an organization held when it was read.
type GitHubSnapshot struct {
	Repositories []GitHubRepository
	PullRequests []GitHubPullRequest
	ReadAt       time.Time
}
