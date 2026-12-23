//go:build desktop

package main

import (
	"encoding/json"
	"log/slog"
	"net/url"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	httpadapter "github.com/kubernetichq/kubernetic/backend/internal/adapters/http"
)

// The app's windows, and the tabs that move between them. A window's tabs,
// their histories and what is remembered of them are its page's
// (ui/src/lib/tabs.ts); a page sees only its own window, so the app does what
// takes them all: which window a dragged tab is over, opening one for a tab
// torn off, handing tabs from one page to another, and closing the window that
// gave its last. Pages ask with a tabsMessage and are told with a tabsEvent.
const (
	// tabsMessage, then a tabMessage's JSON.
	tabsMessage = "kubernetic:tabs:"
	// tabsEvent, dispatched on a page's window, carries a tabEvent.
	tabsEvent = "kubernetic:tabs"
	// windowParam names the window to its page, which remembers its tabs by it.
	windowParam = "window"
	// maxWindows is how many a page can have the app open.
	maxWindows = 20

	windowWidth  = 1440
	windowHeight = 900
	// A third of a laptop's screen across, and under half of it down: windows go side by side and stacked. The page
	// lays itself out as on a phone when narrow.
	minWindowWidth  = 480
	minWindowHeight = 360
	// tabInset is about how far into a window its first tab is: a window opened for a tab has it under the pointer.
	tabInset = 200
	// cascade is how far from the window it came from one opens that wasn't dropped anywhere.
	cascade = 28
	// unseenFor is how long a window opened for a tab may take to have something to show, before it is shown as it is.
	unseenFor = 700 * time.Millisecond
)

// tabMessage is what a page asks. X and Y are where the pointer is in its
// window, in its pixels, but for open's, which are a dropped event's.
type tabMessage struct {
	Type string `json:"type"`
	// Seq orders a drag's messages, which Wails hands over concurrently.
	Seq float64  `json:"seq"`
	X   *float64 `json:"x"`
	Y   *float64 `json:"y"`
	// Bar is how tall the window's top is.
	Bar float64 `json:"bar"`
	Tab string  `json:"tab"`
	// Only is a window's only tab, which moves by moving its window.
	Only   bool            `json:"only"`
	Window string          `json:"window"`
	To     string          `json:"to"`
	Tabs   json.RawMessage `json:"tabs"`
	// Close is that the window gave all its tabs, and goes.
	Close bool `json:"close"`
	// Color is the asking page's background, red, green and blue: a new window's until its page paints.
	Color *[3]uint8 `json:"color"`
}

// tabEvent is what a page is told.
type tabEvent struct {
	Type   string          `json:"type"`
	X      *float64        `json:"x,omitempty"`
	Y      *float64        `json:"y,omitempty"`
	Tab    string          `json:"tab,omitempty"`
	To     string          `json:"to,omitempty"`
	Window string          `json:"window,omitempty"`
	Tabs   json.RawMessage `json:"tabs,omitempty"`
}

type desktopWindows struct {
	app *application.App
	// addr and token are where the pages are served, set before the first window opens.
	addr, token string
	// quitting keeps the windows closing with the app from being forgotten: the next start has their tabs.
	quitting atomic.Bool

	// mu is never taken on the main thread, which what it guards waits for.
	mu sync.Mutex
	// recent is the windows' names, the one focused last first: as they are stacked.
	recent []string
	seq    map[string]float64
	// over is the window a dragged tab is over, whose page shows where it would go.
	over string
}

// open opens a window of the app on the portal; bounds nil centers it, and a
// color is its background until its page paints. A window of that name comes
// to the front instead.
func (d *desktopWindows) open(name string, bounds *application.Rect, color *[3]uint8) {
	if w, ok := d.app.Window.GetByName(name); ok {
		w.Focus()
		return
	}
	link := httpadapter.LocalLink(d.addr, d.token)
	if name != mainWindow {
		link += "&" + windowParam + "=" + url.QueryEscape(name)
	}
	opts := application.WebviewWindowOptions{
		Name:             name,
		Title:            "Kubernetic",
		URL:              link,
		Width:            windowWidth,
		Height:           windowHeight,
		MinWidth:         minWindowWidth,
		MinHeight:        minWindowHeight,
		BackgroundColour: application.NewRGB(10, 10, 10),
		// On Windows: no title bar, but the shadow and Windows 11's rounded corners. The page draws the top.
		Frameless: frameless,
		// The traffic lights stay, over the page's own top (`WindowBar`), which moves the window.
		Mac: application.MacWindow{
			TitleBar:           application.MacTitleBarHidden,
			WebviewPreferences: application.MacWebviewPreferences{ApplicationNameForUserAgent: desktopUserAgent},
		},
		Linux: application.LinuxWindow{Icon: windowIcon},
	}
	if color != nil {
		opts.BackgroundColour = application.NewRGB(color[0], color[1], color[2])
	}
	if bounds != nil {
		opts.InitialPosition = application.WindowXY
		opts.X, opts.Y, opts.Width, opts.Height = bounds.X, bounds.Y, bounds.Width, bounds.Height
	}
	if runtime.GOOS == "darwin" {
		// Wails makes the window there a point smaller than asked, so one opened as big as another would shrink.
		opts.Width++
		opts.Height++
	}
	w := d.app.Window.NewWithOptions(opts)
	stopRubberBanding(w)
	if bounds != nil {
		// Opened for a tab: seen once its page has painted it (`painted`), not while it loads.
		setUnseen(w, true)
		time.AfterFunc(unseenFor, func() { setUnseen(w, false) })
	}
	d.recent = append([]string{name}, d.recent...)
	w.OnWindowEvent(events.Common.WindowFocus, func(*application.WindowEvent) { d.focused(name) })
	w.OnWindowEvent(events.Common.WindowClosing, func(*application.WindowEvent) { d.closed(name) })
}

// openMain opens the app's first window, whose page takes in the tabs of the others it had.
func (d *desktopWindows) openMain(addr, token string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.addr, d.token = addr, token
	d.open(mainWindow, nil, nil)
}

// front is the window focused last, if any is open.
func (d *desktopWindows) front() (application.Window, bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.frontLocked()
}

func (d *desktopWindows) frontLocked() (application.Window, bool) {
	for _, name := range d.recent {
		if w, ok := d.app.Window.GetByName(name); ok {
			return w, true
		}
	}
	return nil, false
}

func (d *desktopWindows) focused(name string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if i := slices.Index(d.recent, name); i > 0 {
		d.recent = append([]string{name}, slices.Delete(d.recent, i, i+1)...)
	}
}

// closed forgets a window closed while others stay, as a browser does; the
// last one's tabs, and those of every window open when the app quits, are kept
// for the next start.
func (d *desktopWindows) closed(name string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.quitting.Load() {
		return
	}
	d.recent = slices.DeleteFunc(d.recent, func(n string) bool { return n == name })
	delete(d.seq, name)
	if d.over == name {
		d.over = ""
	}
	if w, ok := d.frontLocked(); ok {
		tellPage(w, tabEvent{Type: "closed", Window: name})
	}
}

// gather brings every window's tabs into the one in front.
func (d *desktopWindows) gather() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if w, ok := d.frontLocked(); ok {
		d.gatherInto(w.Name())
	}
}

func (d *desktopWindows) gatherInto(to string) {
	for _, name := range d.recent {
		if w, ok := d.app.Window.GetByName(name); ok && name != to {
			tellPage(w, tabEvent{Type: "leave", To: to})
		}
	}
}

// windowName is a name a page may give a window: what newTabId makes.
var windowName = regexp.MustCompile(`^[a-z0-9]{1,40}$`)

// message runs a tabsMessage; false for any other message.
func (d *desktopWindows) message(w application.Window, message string) bool {
	body, ok := strings.CutPrefix(message, tabsMessage)
	if !ok {
		return false
	}
	var m tabMessage
	if err := json.Unmarshal([]byte(body), &m); err != nil {
		slog.Warn("a message about tabs the app can't read", "err", err)
		return true
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	switch m.Type {
	case "drag", "end", "drop":
		if m.Seq <= d.seq[w.Name()] {
			return true
		}
		if d.seq == nil {
			d.seq = map[string]float64{}
		}
		d.seq[w.Name()] = m.Seq
		d.drag(w, m)
	case "open":
		d.openFor(w, m)
	case "join":
		to, ok := d.app.Window.GetByName(m.To)
		if !ok || m.To == w.Name() {
			// Gone meanwhile: the tabs go back where they were.
			tellPage(w, tabEvent{Type: "join", Tabs: m.Tabs})
			return true
		}
		tellPage(to, tabEvent{Type: "join", Tabs: m.Tabs, X: m.X})
		if m.X != nil {
			to.Focus()
		}
		if m.Close {
			w.Close()
		}
	case "gather":
		d.gatherInto(w.Name())
	default:
		slog.Warn("unknown message about tabs", "type", m.Type)
	}
	return true
}

// drag follows a tab dragged out of w's top, and says what becomes of it once
// it is let go: into the window whose top it is over, else one of its own.
func (d *desktopWindows) drag(w application.Window, m tabMessage) {
	if m.Type == "end" || m.X == nil || m.Y == nil {
		d.setOver("", 0)
		return
	}
	from := w.Bounds()
	zoom := w.GetZoom()
	if zoom <= 0 {
		zoom = 1
	}
	at := application.Point{X: from.X + int(*m.X*zoom), Y: from.Y + int(*m.Y*zoom)}
	target, x := d.under(at, w.Name(), m.Bar)
	if m.Type == "drag" {
		d.setOver(target, x)
		return
	}
	d.setOver("", 0)
	switch {
	case target != "":
		tellPage(w, tabEvent{Type: "dropped", Tab: m.Tab, To: target, X: &x})
	case m.Only:
		if !w.IsFullscreen() {
			b := d.placed(at, from, m.Bar)
			w.SetPosition(b.X, b.Y)
		}
	default:
		sx, sy := float64(at.X), float64(at.Y)
		tellPage(w, tabEvent{Type: "dropped", Tab: m.Tab, X: &sx, Y: &sy})
	}
}

// setOver shows the window a tab is over where it would go, and stops showing it in the last one.
func (d *desktopWindows) setOver(name string, x float64) {
	if d.over != "" && d.over != name {
		if w, ok := d.app.Window.GetByName(d.over); ok {
			tellPage(w, tabEvent{Type: "over"})
		}
	}
	d.over = name
	if w, ok := d.app.Window.GetByName(name); name != "" && ok {
		tellPage(w, tabEvent{Type: "over", X: &x})
	}
}

// stacked is a window and where it is, scaled by its page's zoom.
type stacked struct {
	name   string
	bounds application.Rect
	zoom   float64
}

// under is the window other than from whose top is under at, and where along its page.
func (d *desktopWindows) under(at application.Point, from string, bar float64) (string, float64) {
	var stack []stacked
	for _, name := range d.recent {
		if w, ok := d.app.Window.GetByName(name); ok && !w.IsMinimised() {
			zoom := w.GetZoom()
			if zoom <= 0 {
				zoom = 1
			}
			stack = append(stack, stacked{name, w.Bounds(), zoom})
		}
	}
	return topUnder(at, from, bar, stack)
}

// topUnder is under's: the first window of the stack (the front one first)
// holding the point hides those behind it, and takes the tab by its top alone.
func topUnder(at application.Point, from string, bar float64, stack []stacked) (string, float64) {
	for _, s := range stack {
		if !s.bounds.Contains(at) {
			continue
		}
		if s.name == from || float64(at.Y-s.bounds.Y) > bar*s.zoom {
			return "", 0
		}
		return s.name, float64(at.X-s.bounds.X) / s.zoom
	}
	return "", 0
}

// openFor opens a window for tabs its page has already put aside for it
// (ui/src/lib/tabs.ts): where they were dropped, else beside the one asking.
func (d *desktopWindows) openFor(w application.Window, m tabMessage) {
	if !windowName.MatchString(m.Window) || m.Window == mainWindow || len(d.recent) >= maxWindows {
		slog.Warn("not opening a window", "name", m.Window, "open", len(d.recent))
		return
	}
	from := w.Bounds()
	if w.IsFullscreen() || w.IsMaximised() {
		from.Width, from.Height = windowWidth, windowHeight
	}
	at := application.Point{X: from.X + tabInset + cascade*len(d.recent), Y: from.Y + cascade*len(d.recent) + int(m.Bar/2)}
	if m.X != nil && m.Y != nil {
		at = application.Point{X: int(*m.X), Y: int(*m.Y)}
	}
	b := d.placed(at, from, m.Bar)
	d.open(m.Window, &b, m.Color)
}

// placed is where a window of size's goes for its first tab to be at a point.
func (d *desktopWindows) placed(at application.Point, size application.Rect, bar float64) application.Rect {
	var area application.Rect
	if s := d.app.Screen.ScreenNearestDipPoint(at); s != nil {
		area = s.WorkArea
	}
	return placeAt(at, size, bar, area)
}

// placeAt keeps the window's top on the screen, to hold it by; an empty area is no screen known.
func placeAt(at application.Point, size application.Rect, bar float64, area application.Rect) application.Rect {
	b := application.Rect{X: at.X - tabInset, Y: at.Y - int(bar/2), Width: size.Width, Height: size.Height}
	if area.Width > 0 && area.Height > 0 {
		b.Width, b.Height = min(b.Width, area.Width), min(b.Height, area.Height)
		b.X = max(area.X-b.Width+2*tabInset, min(b.X, area.X+area.Width-2*tabInset))
		b.Y = max(area.Y, min(b.Y, area.Y+area.Height-2*int(bar)))
	}
	return b
}

// tellPage dispatches a tabsEvent on a window's page. json.Marshal's output is
// JavaScript as it is: it escapes <, >, & and the line separators.
func tellPage(w application.Window, e tabEvent) {
	detail, err := json.Marshal(e)
	if err != nil {
		slog.Warn("telling a window about tabs", "err", err)
		return
	}
	w.ExecJS("window.dispatchEvent(new CustomEvent(\"" + tabsEvent + "\", {detail: " + string(detail) + "}))")
}
