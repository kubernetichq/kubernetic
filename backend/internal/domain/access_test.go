package domain

import (
	"slices"
	"testing"
)

func TestGlob(t *testing.T) {
	tests := []struct {
		pattern, value string
		want           bool
	}{
		{"*", "anything", true},
		{"prod-*", "prod-eu-west-1", true},
		{"prod-*", "staging-eu", false},
		{"*-eu-*", "prod-eu-west", true},
		{"hub", "hub", true},
		{"hub", "hub-2", false},
		{"a.b*", "axb", false},
	}
	for _, tt := range tests {
		if got := Glob(tt.pattern, tt.value); got != tt.want {
			t.Errorf("Glob(%q, %q) = %v, want %v", tt.pattern, tt.value, got, tt.want)
		}
	}
}

func TestEffectiveAccess(t *testing.T) {
	admins := AccessPolicy{Name: "admins", Subjects: []Subject{{Kind: "Group", Name: "platform-admins"}}, Rules: []AccessRule{{Verbs: []string{"*"}}}}
	admins.UI = &struct {
		Pages  []string `json:"pages"`
		Studio bool     `json:"studio"`
	}{Pages: []string{"*"}, Studio: true}
	me := AccessPolicy{Name: "me", Subjects: []Subject{{Kind: "User", Name: "dana@example.com"}}, Rules: []AccessRule{{Verbs: []string{"get"}}}}
	other := AccessPolicy{Name: "other", Subjects: []Subject{{Kind: "Group", Name: "qa"}}}

	tests := []struct {
		name         string
		user         User
		wantPolicies []string
		wantStudio   bool
	}{
		{"by group", User{Username: "x", Groups: []string{"platform-admins"}}, []string{"admins"}, true},
		{"by user", User{Username: "dana@example.com"}, []string{"me"}, false},
		{"by both", User{Username: "dana@example.com", Groups: []string{"platform-admins"}}, []string{"admins", "me"}, true},
		{"by neither", User{Username: "y", Groups: []string{"dev"}}, []string{}, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			a := EffectiveAccess(tt.user, []AccessPolicy{admins, me, other})
			if !slices.Equal(a.Policies, tt.wantPolicies) || a.Studio != tt.wantStudio {
				t.Fatalf("got policies %v studio %v", a.Policies, a.Studio)
			}
		})
	}
}
