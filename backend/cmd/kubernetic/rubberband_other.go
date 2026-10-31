//go:build desktop && !darwin

package main

import "github.com/wailsapp/wails/v3/pkg/application"

// stopRubberBanding: only macOS' webview bounces what scrolls past its ends.
func stopRubberBanding(*application.WebviewWindow) {}
