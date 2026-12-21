//go:build desktop

// The desktop app: the portal run locally, in a window of its own. Built with
// `-tags desktop` (and, on macOS and Linux, CGO for the system's webview,
// WebKit and WebKitGTK; Windows' is reached from pure Go, so that build
// cross-compiles), it is the same binary
// as the CLI, whose default command is then `desktop`. The window opens the
// server it starts itself on loopback, as a browser would: nothing of Wails'
// own runs in the page (no asset server, no bindings), so the UI, its
// WebSockets and localOnly's checks are those of `serve`. On macOS the window
// has no title bar: the page draws the window's top (`WindowBar`, with back,
// forward and tabs), knows it is here by `desktopUserAgent`, and moves the
// window with the message Wails' own runtime would send (`wails:drag`). On
// Windows the window is frameless (`frameless`, desktop_windows.go): the page
// draws its top the same way, with the window's buttons on it
// (`windowMessage`), and resizes it from its edges (`wails:resize:`). On Linux
// it keeps its title bar and has no menu: the page is as in a browser.

package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync/atomic"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	httpadapter "github.com/kubernetichq/kubernetic/backend/internal/adapters/http"
	"github.com/kubernetichq/kubernetic/backend/internal/adapters/selfupdate"
	portal "github.com/kubernetichq/kubernetic/backend/internal/app"
	"github.com/kubernetichq/kubernetic/backend/internal/config"
)

const defaultCommand = "desktop"

// serverCommands is false: the app is the Desktop edition, the portal run
// locally as you, and nothing else. serve, install and github, which run the
// Portal edition on a cluster, are the CLI's and the image's, never the app's.
const serverCommands = false

const usage = `Usage: Kubernetic [command]

Commands:
  desktop   Open the app: the portal on this machine, as you (default)
  version   Print the version
  licenses  Print the license, and the third-party notices it carries
`

const (
	// desktopAddress is where the app serves. It stays the same from one
	// run to the next because the browser keeps what the UI remembers
	// (sidebar, columns, scope, colour mode) per origin; another port starts
	// from nothing. If it is taken, the app serves on any free port instead,
	// and never talks to whatever holds it.
	desktopAddress = "127.0.0.1:18080"
	// desktopID is the app's bundle ID, Kubernetic.app 4.x's (it replaces
	// it): a second launch focuses the first's window.
	desktopID  = "com.kubernetic.desktop"
	mainWindow = "main"
	// desktopUserAgent ends the window's user agent: the UI draws the
	// window's top where it finds it (ui/src/lib/desktopWindow.ts).
	desktopUserAgent = "KuberneticDesktop"
	// openMessage, then a link, asks the app to open it in the browser
	// (ui/src/lib/desktopWindow.ts): the window opens no tabs or windows of
	// its own, so a link that would (a port forward, `target="_blank"`) goes
	// there.
	openMessage = "kubernetic:open:"
	// windowMessage, then minimise, maximise (which restores a maximised
	// window) or close, is a button of a frameless window's top, which the
	// page draws (ui/src/lib/desktopWindow.ts).
	windowMessage = "kubernetic:window:"
	// saveMessage, then JSON of a file's name and content, asks the app to
	// save what the page made (a table's CSV or JSON): the webview downloads
	// nothing, so the app asks where in its own save dialog and writes it
	// there (ui/src/lib/download.ts).
	saveMessage = "kubernetic:save:"
	// maxSave is the most a page may ask to save.
	maxSave = 64 << 20
)

// extraCommand runs the desktop app, and what it asks of itself.
func extraCommand(ctx context.Context, cmd string, args []string) (bool, error) {
	// Kubernetic 4.x's updater, having put this app in its place, opens it by
	// the updater it expects inside: this binary, by another name.
	if selfupdate.IsShipIt(os.Args[0]) {
		return true, selfupdate.ShipIt(os.Args[1:])
	}
	switch cmd {
	case "desktop":
		return true, desktop(ctx, args)
	case selfupdate.RelaunchCommand:
		// This version, just put in the old one's place and started by it.
		if err := selfupdate.AfterUpdate(args); err != nil {
			return true, err
		}
		return true, desktop(ctx, nil)
	case shellEnvCommand:
		return true, printEnv()
	}
	return false, nil
}

func desktop(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("desktop", flag.ContinueOnError)
	if err := fs.Parse(args); err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	if dir, err := logDir(); err == nil {
		path, closeLog := logToFile(dir)
		defer closeLog()
		slog.Info("starting", "version", version, "log", path)
	}

	// Before the login shell's is taken: an update opens the app again with
	// the environment it started with.
	env := os.Environ()

	var app *application.App
	// Where the page is served, once the server listens: only its own page asks the app for anything.
	var pageAddr atomic.Pointer[string]
	app = application.New(application.Options{
		Name:        "Kubernetic",
		Description: "Your Kubernetes clusters, with your own kubeconfig.",
		Mac:         application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: true},
		// GTK's application ID, and Wayland's app_id: what a .desktop file
		// named after it matches.
		Linux: application.LinuxOptions{ApplicationID: desktopID},
		RawMessageHandler: func(w application.Window, message string, from *application.OriginInfo) {
			if fromPage(from, pageAddr.Load()) && !windowCommand(w, message) && !saveFile(app, w, message) {
				openInBrowser(app, message)
			}
		},
		// Exits here when the app already runs, after bringing its window up.
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: desktopID,
			OnSecondInstanceLaunch: func(application.SecondInstanceData) {
				if w, ok := app.Window.GetByName(mainWindow); ok {
					w.Restore()
					w.Show()
					w.Focus()
				}
			},
		},
	})

	app.Menu.Set(appMenu(app))

	// Errors before the window opens are shown in a dialog: started from
	// Finder, nobody reads stderr.
	served := make(chan error, 1)
	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
		go func() {
			err := start(ctx, app, &pageAddr, env)
			served <- err
			if err != nil && ctx.Err() == nil {
				app.Dialog.Error().SetTitle("Kubernetic stopped").SetMessage(err.Error()).Show()
			}
			app.Quit()
		}()
	})
	go func() {
		<-ctx.Done()
		app.Quit()
	}()

	runErr := app.Run()
	cancel()
	select {
	case err := <-served:
		return errors.Join(runErr, err)
	default:
		return runErr
	}
}

// start serves the portal as `serve` does, run locally, and opens the window
// on it; it returns when the server stops.
func start(ctx context.Context, app *application.App, pageAddr *atomic.Pointer[string], env []string) error {
	// Before anything reads PATH or KUBECONFIG: credential plugins (gcloud,
	// kubelogin, aws) are found through them.
	importShellEnv(ctx, slog.Default())
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	if cfg.Auth.Mode != config.AuthKubeconfig {
		return fmt.Errorf("the app runs the portal on this machine, as you: auth.mode must be %s, not %s (%s)", config.AuthKubeconfig, cfg.Auth.Mode, config.Source())
	}
	ln, err := net.Listen("tcp", desktopAddress)
	if err != nil {
		slog.Warn("serving on another port: what the UI remembers starts over", "address", desktopAddress, "err", err)
		if ln, err = net.Listen("tcp", "127.0.0.1:0"); err != nil {
			return err
		}
	}
	// Made here and handed over in memory: never in a flag or the
	// environment, which other processes can read.
	token := httpadapter.NewLocalToken()
	addr := ln.Addr().String()
	pageAddr.Store(&addr)
	w := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:             mainWindow,
		Title:            "Kubernetic",
		URL:              httpadapter.LocalLink(ln.Addr().String(), token),
		Width:            1440,
		Height:           900,
		MinWidth:         800,
		MinHeight:        560,
		BackgroundColour: application.NewRGB(10, 10, 10),
		// On Windows: no title bar, but the shadow and Windows 11's rounded corners. The page draws the top.
		Frameless: frameless,
		// The traffic lights stay, over the page's own top (`WindowBar`), which moves the window.
		Mac: application.MacWindow{
			TitleBar:           application.MacTitleBarHidden,
			WebviewPreferences: application.MacWebviewPreferences{ApplicationNameForUserAgent: desktopUserAgent},
		},
		Linux: application.LinuxWindow{Icon: windowIcon},
	})
	stopRubberBanding(w)
	return runServer(ctx, cfg, serveOptions{
		listener: ln, token: token, app: true,
		findInstaller: func() (portal.UpdateInstaller, string) { return findInstaller(env) }, quit: app.Quit,
	})
}

// findInstaller is how the app is updated where it is: by itself, by the
// package manager that installed it, or, with neither, by a download.
func findInstaller(env []string) (portal.UpdateInstaller, string) {
	i, err := selfupdate.New(env)
	if err == nil {
		return i, ""
	}
	slog.Info("the app doesn't install its own updates", "why", err)
	if m, ok := errors.AsType[*selfupdate.ManagedError](err); ok {
		return nil, m.By
	}
	return nil, ""
}

// fromPage is whether a message came from the main frame of the page the
// server serves at addr: Wails gives the frame's URL (its "origin"), the
// token's link included. On Windows it doesn't say which frame it is, but gives
// the main frame's URL (TopOrigin) beside it. On Linux it gives neither, only
// the window's URL (originIsTheWindow): a frame within it could ask too, but
// the page has none of another origin's, and all it can ask for is a link
// opened in the browser.
func fromPage(from *application.OriginInfo, addr *string) bool {
	if from == nil || addr == nil || !(from.IsMainFrame || from.Origin == from.TopOrigin || originIsTheWindow) {
		return false
	}
	u, err := url.Parse(from.Origin)
	return err == nil && u.Scheme == "http" && u.Host == *addr
}

// originIsTheWindow is whether Wails gives the window's URL as a message's
// origin, whichever frame sent it: on Linux (desktop_linux.go).
var originIsTheWindow bool

// frameless is whether the window has no frame of its own, the page drawing
// its top, buttons and all: on Windows (desktop_windows.go). macOS keeps its
// frame and hides only the title bar.
var frameless bool

// windowCommand runs a windowMessage: a button of the top the page draws.
// It is false for any other message.
func windowCommand(w application.Window, message string) bool {
	cmd, ok := strings.CutPrefix(message, windowMessage)
	if !ok {
		return false
	}
	switch cmd {
	case "minimise":
		w.Minimise()
	case "maximise":
		w.ToggleMaximise()
	case "close":
		w.Close()
	default:
		slog.Warn("unknown window command", "command", cmd)
	}
	return true
}

// windowIcon is the window's icon where the window carries one: on Linux
// (desktop_linux.go). macOS and Windows take the app's.
var windowIcon []byte

// openInBrowser opens the link an openMessage carries in the user's browser:
// http and https only, so a page can't have the app run anything else.
func openInBrowser(app *application.App, message string) {
	link, ok := strings.CutPrefix(message, openMessage)
	if !ok {
		return
	}
	u, err := url.Parse(link)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		slog.Warn("not opening a link in the browser", "link", link)
		return
	}
	if err := app.Browser.OpenURL(u.String()); err != nil {
		slog.Warn("opening a link in the browser", "link", u.String(), "err", err)
	}
}

// savedFile is what a saveMessage carries.
type savedFile struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

// parseSave reads a saveMessage: false for any other message, an error for
// one that asks too much or names no file. The name is only what the save
// dialog suggests: its folder, if any, is dropped.
func parseSave(message string) (savedFile, bool, error) {
	body, ok := strings.CutPrefix(message, saveMessage)
	if !ok {
		return savedFile{}, false, nil
	}
	if len(body) > maxSave {
		return savedFile{}, true, fmt.Errorf("%d bytes, more than %d", len(body), maxSave)
	}
	var f savedFile
	if err := json.Unmarshal([]byte(body), &f); err != nil {
		return savedFile{}, true, err
	}
	f.Name = filepath.Base(filepath.Clean("/" + strings.ReplaceAll(f.Name, "\\", "/")))
	if f.Name == "/" || f.Name == "." || f.Name == "" {
		return savedFile{}, true, errors.New("no file name")
	}
	return f, true, nil
}

// saveFile runs a saveMessage: the save dialog, then the file written where
// the user picked. It is false for any other message.
func saveFile(app *application.App, w application.Window, message string) bool {
	f, ok, err := parseSave(message)
	if !ok {
		return false
	}
	if err != nil {
		slog.Warn("not saving a file", "err", err)
		return true
	}
	// The dialog waits for the user: off the thread the message came on.
	go func() {
		dialog := app.Dialog.SaveFile().SetFilename(f.Name).CanCreateDirectories(true)
		if w != nil {
			dialog.AttachToWindow(w)
		}
		path, err := dialog.PromptForSingleSelection()
		if err != nil || path == "" {
			if err != nil {
				slog.Warn("save dialog", "err", err)
			}
			return
		}
		if err := os.WriteFile(path, []byte(f.Content), 0o644); err != nil {
			slog.Warn("saving a file", "path", path, "err", err)
		}
	}()
	return true
}

// appMenu is Wails' default menu, but for ⌘W: that closes the tab, in the
// page (as ⌘T opens one), and closing the window is ⇧⌘W, as in a browser.
// And on macOS, "About Kubernetic" is the page's About dialog, with the
// open-source licenses, not the native panel, which has no room for them.
// Help is ours too: Wails' only opens wails.io, in the app's own window.
func appMenu(app *application.App) *application.Menu {
	menu := app.Menu.New()
	if runtime.GOOS == "darwin" {
		// Wails' AppMenu role, with About our own.
		m := menu.AddSubmenu("Kubernetic")
		m.Add("About Kubernetic").OnClick(func(*application.Context) { askPage(app, aboutEvent) })
		m.Add("Check for Updates…").OnClick(func(*application.Context) { askPage(app, checkUpdatesEvent) })
		m.AddSeparator()
		m.AddRole(application.ServicesMenu)
		m.AddSeparator()
		m.AddRole(application.Hide)
		m.AddRole(application.HideOthers)
		m.AddRole(application.UnHide)
		m.AddSeparator()
		m.AddRole(application.Quit)
	}
	menu.AddSubmenu("File").Add("Close Window").SetAccelerator("CmdOrCtrl+Shift+w").OnClick(func(*application.Context) {
		if w := app.Window.Current(); w != nil {
			w.Close()
		}
	})
	menu.AddRole(application.EditMenu)
	menu.AddRole(application.ViewMenu)
	menu.AddRole(application.WindowMenu)
	menu.AddSubmenu("Help").Add("Join the Discord").OnClick(func(*application.Context) {
		openInBrowser(app, openMessage+discordURL)
	})
	return menu
}

// discordURL invites to the community's Discord. Where there is no native
// menu the page's user menu links it (DISCORD_URL in ui/src/lib/community.ts).
const discordURL = "https://discord.com/invite/rwMKFKtCv4"

// aboutEvent, dispatched on the page's window, opens its About dialog
// (ui/src/lib/desktopWindow.ts): Kubernetic's version and license, and the
// third-party notices the binary carries.
const aboutEvent = "kubernetic:about"

// checkUpdatesEvent opens the About dialog too, checking for a newer version
// at once: it says what the check finds, and installs it.
const checkUpdatesEvent = "kubernetic:check-updates"

// askPage brings the window up and dispatches event on its page. Wails
// runs the script only once the page has said it is ready, as its runtime
// would: the page says so once it listens for both events (onAboutRequest).
func askPage(app *application.App, event string) {
	w, ok := app.Window.GetByName(mainWindow)
	if !ok {
		return
	}
	w.Show()
	w.Focus()
	w.ExecJS("window.dispatchEvent(new Event(" + strconv.Quote(event) + "))")
}
