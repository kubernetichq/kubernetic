package aggregated

import (
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// object is a Repository or PullRequest as the API serves it. Everything
// GitHub says is under spec: there is no desired state apart from it.
type object struct {
	APIVersion string   `json:"apiVersion"`
	Kind       string   `json:"kind"`
	Metadata   metadata `json:"metadata"`
	Spec       any      `json:"spec"`
	// cells are its row in a Table.
	cells []any
}

type metadata struct {
	Name              string            `json:"name"`
	Namespace         string            `json:"namespace"`
	UID               string            `json:"uid"`
	ResourceVersion   string            `json:"resourceVersion,omitempty"`
	CreationTimestamp string            `json:"creationTimestamp"`
	Labels            map[string]string `json:"labels,omitempty"`
}

type repositorySpec struct {
	Owner            string   `json:"owner"`
	Name             string   `json:"name"`
	FullName         string   `json:"fullName"`
	Description      string   `json:"description,omitempty"`
	URL              string   `json:"url"`
	Visibility       string   `json:"visibility"`
	Archived         bool     `json:"archived"`
	DefaultBranch    string   `json:"defaultBranch,omitempty"`
	Language         string   `json:"language,omitempty"`
	Topics           []string `json:"topics,omitempty"`
	PushedAt         string   `json:"pushedAt,omitempty"`
	OpenPullRequests int      `json:"openPullRequests"`
}

// login is a list item, so that a path can pick one: `spec.assignees[login=octocat]`.
type login struct {
	Login string `json:"login"`
}

type pullRequestSpec struct {
	Owner      string   `json:"owner"`
	Repository string   `json:"repository"`
	Number     int      `json:"number"`
	Title      string   `json:"title"`
	URL        string   `json:"url"`
	State      string   `json:"state"`
	Draft      bool     `json:"draft"`
	Author     string   `json:"author,omitempty"`
	BaseRef    string   `json:"baseRef"`
	HeadRef    string   `json:"headRef"`
	Labels     []string `json:"labels,omitempty"`
	Assignees  []login  `json:"assignees,omitempty"`
	Reviewers  []login  `json:"reviewers,omitempty"`
	// ReviewDecision: approved, changesRequested or reviewRequired.
	ReviewDecision string `json:"reviewDecision,omitempty"`
	UpdatedAt      string `json:"updatedAt"`
}

type column struct {
	Name string `json:"name"`
	Type string `json:"type"`
	// Priority above 0 shows with `-o wide` only.
	Priority int `json:"priority"`
}

type kind struct {
	kind, resource, singular string
	shortNames               []string
	columns                  []column
	objects                  func(namespace string, s domain.GitHubSnapshot) []object
}

// RepositoryLabel is on every pull request: its repository, to select by.
const RepositoryLabel = Group + "/repository"

var kinds = []kind{
	{
		kind: "Repository", resource: "repositories", singular: "repository", shortNames: []string{"repo", "repos"},
		columns: []column{{Name: "Name", Type: "string"}, {Name: "Visibility", Type: "string"}, {Name: "Archived", Type: "boolean"}, {Name: "Language", Type: "string"}, {Name: "Open PRs", Type: "integer"}, {Name: "Pushed", Type: "date"}, {Name: "URL", Type: "string", Priority: 1}},
		objects: func(namespace string, s domain.GitHubSnapshot) []object {
			out := make([]object, 0, len(s.Repositories))
			for _, r := range s.Repositories {
				name := objectName(r.Name)
				visibility := strings.ToLower(r.Visibility)
				out = append(out, object{
					APIVersion: GroupVersion, Kind: "Repository",
					Metadata: metadata{Name: name, Namespace: namespace, UID: r.ID, CreationTimestamp: timestamp(r.CreatedAt)},
					Spec: repositorySpec{
						Owner: r.Owner, Name: r.Name, FullName: r.Owner + "/" + r.Name, Description: r.Description, URL: r.URL, Visibility: visibility, Archived: r.Archived,
						DefaultBranch: r.DefaultBranch, Language: r.Language, Topics: r.Topics, PushedAt: timestamp(r.PushedAt), OpenPullRequests: r.OpenPullRequests,
					},
					cells: []any{name, visibility, r.Archived, r.Language, r.OpenPullRequests, timestamp(r.PushedAt), r.URL},
				})
			}
			return out
		},
	},
	{
		kind: "PullRequest", resource: "pullrequests", singular: "pullrequest", shortNames: []string{"pr", "prs"},
		columns: []column{{Name: "Name", Type: "string"}, {Name: "Title", Type: "string"}, {Name: "Author", Type: "string"}, {Name: "Draft", Type: "boolean"}, {Name: "Opened", Type: "date"}, {Name: "URL", Type: "string", Priority: 1}},
		objects: func(namespace string, s domain.GitHubSnapshot) []object {
			out := make([]object, 0, len(s.PullRequests))
			for _, pr := range s.PullRequests {
				name := objectName(pr.Repository + "-" + strconv.Itoa(pr.Number))
				out = append(out, object{
					APIVersion: GroupVersion, Kind: "PullRequest",
					Metadata: metadata{
						Name: name, Namespace: namespace, UID: pr.ID, CreationTimestamp: timestamp(pr.CreatedAt),
						Labels: map[string]string{RepositoryLabel: objectName(pr.Repository)},
					},
					Spec: pullRequestSpec{
						Owner: pr.Owner, Repository: pr.Repository, Number: pr.Number, Title: pr.Title, URL: pr.URL, State: "open", Draft: pr.Draft,
						Author: pr.Author, BaseRef: pr.BaseRef, HeadRef: pr.HeadRef, Labels: pr.Labels,
						Assignees: logins(pr.Assignees), Reviewers: logins(pr.Reviewers), ReviewDecision: reviewDecision(pr.ReviewDecision), UpdatedAt: timestamp(pr.UpdatedAt),
					},
					cells: []any{name, pr.Title, pr.Author, pr.Draft, timestamp(pr.CreatedAt), pr.URL},
				})
			}
			return out
		},
	},
}

func kindOf(resource string) (kind, bool) {
	for _, k := range kinds {
		if k.resource == resource {
			return k, true
		}
	}
	return kind{}, false
}

// table is items as kubectl prints them. Each row carries its object's
// metadata, or the object whole when whole is set (includeObject=Object).
func (k kind) table(items []object, version string, whole bool) map[string]any {
	rows := make([]any, 0, len(items))
	for _, o := range items {
		var obj any = map[string]any{"kind": "PartialObjectMetadata", "apiVersion": "meta.k8s.io/v1", "metadata": o.Metadata}
		if whole {
			obj = o
		}
		rows = append(rows, map[string]any{"cells": o.cells, "object": obj})
	}
	return map[string]any{
		"kind": "Table", "apiVersion": "meta.k8s.io/v1",
		"metadata":          map[string]any{"resourceVersion": version},
		"columnDefinitions": k.columns,
		"rows":              rows,
	}
}

var notNameRune = regexp.MustCompile(`[^a-z0-9.-]+`)

// objectName is a GitHub name as an object's: a repository's may hold
// capitals and underscores.
func objectName(s string) string {
	return strings.Trim(notNameRune.ReplaceAllString(strings.ToLower(s), "-"), "-.")
}

func timestamp(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

func logins(names []string) []login {
	out := make([]login, len(names))
	for i, n := range names {
		out[i] = login{Login: n}
	}
	return out
}

func reviewDecision(d string) string {
	switch d {
	case "APPROVED":
		return "approved"
	case "CHANGES_REQUESTED":
		return "changesRequested"
	case "REVIEW_REQUIRED":
		return "reviewRequired"
	}
	return ""
}
