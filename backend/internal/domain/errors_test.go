package domain

import (
	"errors"
	"fmt"
	"testing"
)

func TestErrorConstructors(t *testing.T) {
	tests := []struct {
		name       string
		err        *Error
		wantStatus int
		wantReason string
		wantMsg    string
	}{
		{"BadRequest", BadRequest("bad %s", "input"), 400, "BadRequest", "bad input"},
		{"Unauthorized", Unauthorized("no %s", "token"), 401, "Unauthorized", "no token"},
		{"Unauthenticated", Unauthenticated("sign in"), 401, "Unauthenticated", "sign in"},
		{"Forbidden", Forbidden("nope"), 403, "Forbidden", "nope"},
		{"NotFound", NotFound("no %s", "such thing"), 404, "NotFound", "no such thing"},
		{"MethodNotAllowed", MethodNotAllowed("nope"), 405, "MethodNotAllowed", "nope"},
		{"Expired", Expired("too old"), 410, "Expired", "too old"},
		{"Invalid", Invalid("invalid: %s", "reason"), 422, "Invalid", "invalid: reason"},
		{"Unavailable", Unavailable("down: %v", errors.New("dial error")), 503, "ServiceUnavailable", "down: dial error"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if tt.err.Status != tt.wantStatus || tt.err.Reason != tt.wantReason || tt.err.Message != tt.wantMsg {
				t.Fatalf("got %+v, want status=%d reason=%q message=%q", tt.err, tt.wantStatus, tt.wantReason, tt.wantMsg)
			}
			if tt.err.Error() != tt.wantMsg {
				t.Fatalf("Error() = %q, want %q", tt.err.Error(), tt.wantMsg)
			}
			if tt.err.Cluster != "" {
				t.Fatalf("Cluster = %q, want empty", tt.err.Cluster)
			}
		})
	}
}

func TestLoginRequiredSetsCluster(t *testing.T) {
	err := LoginRequired("prod-eu", "your login to %s expired", "prod-eu")
	if err.Status != 401 || err.Reason != "LoginRequired" || err.Cluster != "prod-eu" {
		t.Fatalf("got %+v", err)
	}
	if err.Message != "your login to prod-eu expired" {
		t.Fatalf("message = %q", err.Message)
	}
}

func TestAsError(t *testing.T) {
	original := NotFound("no cluster named %s", "prod-eu")
	if got := AsError(original); got != original {
		t.Fatalf("AsError of an *Error should return it unchanged, got %+v", got)
	}

	wrapped := fmt.Errorf("wrapping: %w", original)
	if got := AsError(wrapped); got != original {
		t.Fatalf("AsError should unwrap to the underlying *Error, got %+v", got)
	}

	plain := errors.New("boom")
	got := AsError(plain)
	if got.Status != 500 || got.Reason != "InternalError" || got.Message != "boom" {
		t.Fatalf("got %+v for a plain error", got)
	}
}

func TestStatusOf(t *testing.T) {
	if got := StatusOf(nil); got != 0 {
		t.Fatalf("StatusOf(nil) = %d, want 0", got)
	}
	if got := StatusOf(NotFound("x")); got != 404 {
		t.Fatalf("StatusOf(NotFound) = %d, want 404", got)
	}
	if got := StatusOf(errors.New("boom")); got != 500 {
		t.Fatalf("StatusOf(plain) = %d, want 500", got)
	}
}
