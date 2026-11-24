//go:build desktop

package main

import (
	"context"
	"runtime"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestFromPage(t *testing.T) {
	addr := "127.0.0.1:18080"
	page := "http://127.0.0.1:18080/?token=x"
	other := "http://other.example/"
	for name, tc := range map[string]struct {
		from  *application.OriginInfo
		addr  *string
		linux bool
		want  bool
	}{
		"macOS, main frame":   {&application.OriginInfo{Origin: page, IsMainFrame: true}, &addr, false, true},
		"macOS, a child":      {&application.OriginInfo{Origin: page}, &addr, false, false},
		"Windows, main frame": {&application.OriginInfo{Origin: page, TopOrigin: page}, &addr, false, true},
		"Windows, a child":    {&application.OriginInfo{Origin: page, TopOrigin: other}, &addr, false, false},
		"Linux, the window":   {&application.OriginInfo{Origin: page}, &addr, true, true},
		"Linux, elsewhere":    {&application.OriginInfo{Origin: other}, &addr, true, false},
		"elsewhere":           {&application.OriginInfo{Origin: other, TopOrigin: other}, &addr, false, false},
		"not listening yet":   {&application.OriginInfo{Origin: page, TopOrigin: page}, nil, false, false},
		"no origin":           {nil, &addr, false, false},
	} {
		originIsTheWindow = tc.linux
		if got := fromPage(tc.from, tc.addr); got != tc.want {
			t.Errorf("%s: fromPage = %v, want %v", name, got, tc.want)
		}
	}
	originIsTheWindow = runtime.GOOS == "linux"
}

// A link to open is no window command: it goes on to openInBrowser.
func TestWindowCommandLeavesLinks(t *testing.T) {
	for _, message := range []string{openMessage + "https://example.com/", "kubernetic:windows:close", ""} {
		if windowCommand(nil, message) {
			t.Errorf("%q: taken as a window command", message)
		}
	}
}

// The app is the Desktop edition only: it never serves the portal for others.
func TestNoServerCommands(t *testing.T) {
	for _, cmd := range []string{"serve", "install", "github"} {
		if err := run(context.Background(), []string{cmd}); err == nil || err.Error() != `unknown command "`+cmd+`"` {
			t.Errorf("%s: err = %v, want unknown command", cmd, err)
		}
	}
}
