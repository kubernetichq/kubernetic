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

// A save message names the file only: its folder is the save dialog's to pick.
func TestParseSave(t *testing.T) {
	for message, want := range map[string]string{
		saveMessage + `{"name":"pods.csv","content":"a"}`:            "pods.csv",
		saveMessage + `{"name":"../../etc/passwd","content":"a"}`:    "passwd",
		saveMessage + `{"name":"C:\\Users\\x\\a.json","content":""}`: "a.json",
		saveMessage + `{"name":"","content":"a"}`:                    "",
		saveMessage + `{"name":"..","content":"a"}`:                  "",
		saveMessage + `not json`:                                     "",
	} {
		f, ok, err := parseSave(message)
		if !ok {
			t.Errorf("%q: not taken as a save", message)
		}
		if (err == nil) != (want != "") || f.Name != want {
			t.Errorf("%q: name %q, err %v; want %q", message, f.Name, err, want)
		}
	}
	if _, ok, _ := parseSave(openMessage + "https://example.com/"); ok {
		t.Error("a link taken as a save")
	}
}

// A dragged tab goes to the front window whose top it is over: never to one
// hidden behind another, nor back to its own.
func TestTopUnder(t *testing.T) {
	rect := func(x, y int) application.Rect { return application.Rect{X: x, Y: y, Width: 1000, Height: 800} }
	stack := []stacked{{"a", rect(0, 0), 1}, {"b", rect(500, 100), 1}, {"c", rect(2000, 0), 2}}
	for name, tc := range map[string]struct {
		at   application.Point
		want string
		x    float64
	}{
		"its own top":            {application.Point{X: 300, Y: 10}, "", 0},
		"another's top":          {application.Point{X: 1200, Y: 110}, "b", 700},
		"hidden behind its own":  {application.Point{X: 600, Y: 110}, "", 0},
		"another's page":         {application.Point{X: 1200, Y: 400}, "", 0},
		"another's top, zoomed":  {application.Point{X: 2100, Y: 70}, "c", 50},
		"the desktop, no window": {application.Point{X: 1800, Y: 10}, "", 0},
	} {
		if got, x := topUnder(tc.at, "a", 40, stack); got != tc.want || x != tc.x {
			t.Errorf("%s: %q at %v, want %q at %v", name, got, x, tc.want, tc.x)
		}
	}
}

// A window opened for a tab can always be held by its top.
func TestPlaceAt(t *testing.T) {
	area := application.Rect{X: 0, Y: 25, Width: 1600, Height: 900}
	size := application.Rect{Width: 1440, Height: 1200}
	if got, want := placeAt(application.Point{X: 700, Y: 300}, size, 40, area), (application.Rect{X: 500, Y: 280, Width: 1440, Height: 900}); got != want {
		t.Errorf("in the screen: %v, want %v", got, want)
	}
	for _, at := range []application.Point{{X: -500, Y: -500}, {X: 9000, Y: 9000}} {
		b := placeAt(at, size, 40, area)
		if b.Y < area.Y || b.Y > area.Y+area.Height-40 || b.X+b.Width < area.X+tabInset || b.X > area.X+area.Width-tabInset {
			t.Errorf("dropped at %v: out of reach at %v", at, b)
		}
	}
	if got := placeAt(application.Point{X: 700, Y: 300}, size, 40, application.Rect{}); got.X != 500 || got.Height != 1200 {
		t.Errorf("no screen known: %v", got)
	}
}
