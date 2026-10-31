//go:build desktop

package main

import (
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestFromPage(t *testing.T) {
	addr := "127.0.0.1:18080"
	page := "http://127.0.0.1:18080/?token=x"
	other := "http://other.example/"
	for name, tc := range map[string]struct {
		from *application.OriginInfo
		addr *string
		want bool
	}{
		"macOS, main frame":   {&application.OriginInfo{Origin: page, IsMainFrame: true}, &addr, true},
		"macOS, a child":      {&application.OriginInfo{Origin: page}, &addr, false},
		"Windows, main frame": {&application.OriginInfo{Origin: page, TopOrigin: page}, &addr, true},
		"Windows, a child":    {&application.OriginInfo{Origin: page, TopOrigin: other}, &addr, false},
		"elsewhere":           {&application.OriginInfo{Origin: other, TopOrigin: other}, &addr, false},
		"not listening yet":   {&application.OriginInfo{Origin: page, TopOrigin: page}, nil, false},
		"no origin":           {nil, &addr, false},
	} {
		if got := fromPage(tc.from, tc.addr); got != tc.want {
			t.Errorf("%s: fromPage = %v, want %v", name, got, tc.want)
		}
	}
}
