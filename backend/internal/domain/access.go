package domain

import (
	"encoding/json"
	"regexp"
	"strings"
)

// IDP API group and version of the IDP's own custom resources.
const (
	IDPGroup   = "portal.kubernetic.com"
	IDPVersion = "v1alpha1"
)

// User is the caller, as the hub cluster authenticated them.
type User struct {
	Username    string   `json:"username"`
	DisplayName string   `json:"displayName"`
	Email       string   `json:"email"`
	Groups      []string `json:"groups"`
}

// ForwardedUser is a user the Kubernetes API server forwarded a request for,
// to an aggregated API server, as its authenticator knows them.
type ForwardedUser struct {
	User
	// Extra is what else the authenticator said of the user, which the
	// cluster's authorizers may need to recognise them: GKE's IAM authorizer
	// reads `user-assertion.cloud.google.com`.
	Extra map[string][]string
}

// Subject names who an AccessPolicy applies to.
type Subject struct {
	Kind string `json:"kind"`
	Name string `json:"name"`
}

// AccessRule is one rule of an AccessPolicy.
type AccessRule struct {
	Clusters   []string `json:"clusters"`
	Namespaces []string `json:"namespaces,omitempty"`
	APIGroups  []string `json:"apiGroups"`
	Resources  []string `json:"resources"`
	Verbs      []string `json:"verbs"`
}

// AccessPolicy is the spec of an `AccessPolicy` custom resource.
type AccessPolicy struct {
	Name     string
	Subjects []Subject    `json:"subjects"`
	Rules    []AccessRule `json:"rules"`
	UI       *struct {
		Pages  []string `json:"pages"`
		Studio bool     `json:"studio"`
	} `json:"ui"`
}

// ParseAccessPolicy reads an AccessPolicy's spec from its object.
func ParseAccessPolicy(o Object) (AccessPolicy, error) {
	var p AccessPolicy
	raw, err := json.Marshal(o["spec"])
	if err != nil {
		return p, err
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return p, Invalid("AccessPolicy %q is invalid: %v", o.Name(), err)
	}
	p.Name = o.Name()
	return p, nil
}

// Access is what the current user may do: the rules of every AccessPolicy they
// are a subject of. The UI uses it to show or hide; Kubernetes RBAC enforces.
type Access struct {
	User     User         `json:"user"`
	Policies []string     `json:"policies"`
	Rules    []AccessRule `json:"rules"`
	Pages    []string     `json:"pages"`
	Studio   bool         `json:"studio"`
	// Unconfigured is true while the hub has no AccessPolicies (see UnconfiguredAccess).
	Unconfigured bool `json:"unconfigured"`
}

// UnconfiguredAccess is what a user may do while the hub has no AccessPolicies
// at all, before an install or after the last one is deleted: the UI hides
// nothing, and Kubernetes RBAC answers every request as it always does. It
// grants nothing the user's own credentials don't.
func UnconfiguredAccess(user User) Access {
	all := []string{"*"}
	return Access{
		User:         user,
		Policies:     []string{},
		Rules:        []AccessRule{{Clusters: all, APIGroups: all, Resources: all, Verbs: all}},
		Pages:        all,
		Studio:       true,
		Unconfigured: true,
	}
}

// EffectiveAccess combines the policies that name user, directly or by group.
func EffectiveAccess(user User, policies []AccessPolicy) Access {
	a := Access{User: user, Policies: []string{}, Rules: []AccessRule{}, Pages: []string{}}
	for _, p := range policies {
		if !subjectsMatch(p.Subjects, user) {
			continue
		}
		a.Policies = append(a.Policies, p.Name)
		a.Rules = append(a.Rules, p.Rules...)
		if p.UI != nil {
			a.Pages = append(a.Pages, p.UI.Pages...)
			a.Studio = a.Studio || p.UI.Studio
		}
	}
	return a
}

func subjectsMatch(subjects []Subject, user User) bool {
	for _, s := range subjects {
		if s.Kind == "User" && s.Name == user.Username {
			return true
		}
		if s.Kind == "Group" {
			for _, g := range user.Groups {
				if g == s.Name {
					return true
				}
			}
		}
	}
	return false
}

// Glob matches a cluster name against a pattern: an exact name, `*`, or `*` wildcards.
func Glob(pattern, value string) bool {
	if pattern == "*" {
		return true
	}
	if !strings.Contains(pattern, "*") {
		return pattern == value
	}
	parts := strings.Split(pattern, "*")
	for i, p := range parts {
		parts[i] = regexp.QuoteMeta(p)
	}
	return regexp.MustCompile("^" + strings.Join(parts, ".*") + "$").MatchString(value)
}
