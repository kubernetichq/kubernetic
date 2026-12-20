package domain

import "testing"

func TestNewer(t *testing.T) {
	for _, tt := range []struct {
		a, b string
		want bool
	}{
		{"5.2.0", "v5.1.0", true},
		{"5.1.1", "5.1.0", true},
		{"5.10.0", "5.9.9", true},
		{"6.0.0", "5.99.0", true},
		{"5.1.0", "v5.1.0", false},
		{"5.0.9", "5.1.0", false},
		// A build from source is no release: nothing is newer than it.
		{"5.2.0", "v5.1.0-3-gabc1234", false},
		{"5.2.0", "v5.1.0-dirty", false},
		{"5.2.0", "dev", false},
		{"5.2.0-rc.1", "5.1.0", false},
	} {
		if got := Newer(tt.a, tt.b); got != tt.want {
			t.Errorf("Newer(%q, %q) = %v, want %v", tt.a, tt.b, got, tt.want)
		}
	}
}
