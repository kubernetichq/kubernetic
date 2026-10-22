//go:build desktop

// The desktop app: the portal run locally, in a window of its own. Built with
// `-tags desktop` (and CGO, for the system's webview), it is the same binary
// as the CLI, whose default command is then `desktop`. The window opens the
// server it starts itself on loopback, as a browser would: nothing of Wails'
// own runs in the page (no asset server, no bindings), so the UI, its
// WebSockets and localOnly's checks are those of `serve`. On macOS the window
// has no title bar: the page draws the window's top (`WindowBar`, with back,
// forward and tabs), knows it is here by `desktopUserAgent`, and moves the
// window with the message Wails' own runtime would send (`wails:drag`).

package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	httpadapter "github.com/harbur/kubernetic-portal/backend/internal/adapters/http"
	"github.com/harbur/kubernetic-portal/backend/internal/config"
)

const defaultCommand = "desktop"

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
)

// extraCommand runs the desktop app, and what it asks of itself.
func extraCommand(ctx context.Context, cmd string, args []string) (bool, error) {
	switch cmd {
	case "desktop":
		return true, desktop(ctx, args)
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

	var app *application.App
	app = application.New(application.Options{
		Name:        "Kubernetic",
		Description: "Your Kubernetes clusters, with your own kubeconfig.",
		Mac:         application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: true},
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
			err := start(ctx, app)
			served <- err
			if err != nil && ctx.Err() == nil {
				app.Dialog.Error().SetTitle("Kubernetic Portal stopped").SetMessage(err.Error()).Show()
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
func start(ctx context.Context, app *application.App) error {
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
	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:             mainWindow,
		Title:            "Kubernetic Portal",
		URL:              httpadapter.LocalLink(ln.Addr().String(), token),
		Width:            1440,
		Height:           900,
		MinWidth:         800,
		MinHeight:        560,
		BackgroundColour: application.NewRGB(10, 10, 10),
		// The traffic lights stay, over the page's own top (`WindowBar`), which moves the window.
		Mac: application.MacWindow{
			TitleBar:           application.MacTitleBarHidden,
			WebviewPreferences: application.MacWebviewPreferences{ApplicationNameForUserAgent: desktopUserAgent},
		},
	})
	return runServer(ctx, cfg, serveOptions{listener: ln, token: token})
}

// appMenu is Wails' default menu, but for ⌘W: that closes the tab, in the
// page (as ⌘T opens one), and closing the window is ⇧⌘W, as in a browser.
func appMenu(app *application.App) *application.Menu {
	menu := app.Menu.New()
	menu.AddRole(application.AppMenu)
	menu.AddSubmenu("File").Add("Close Window").SetAccelerator("CmdOrCtrl+Shift+w").OnClick(func(*application.Context) {
		if w := app.Window.Current(); w != nil {
			w.Close()
		}
	})
	menu.AddRole(application.EditMenu)
	menu.AddRole(application.ViewMenu)
	menu.AddRole(application.WindowMenu)
	menu.AddRole(application.HelpMenu)
	return menu
}
