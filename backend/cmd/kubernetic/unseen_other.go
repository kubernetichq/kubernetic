//go:build desktop && !darwin

package main

import "github.com/wailsapp/wails/v3/pkg/application"

// setUnseen: only macOS keeps a window drawing while it can't be seen. Elsewhere
// it shows at once, in the color of the page it comes from.
func setUnseen(application.Window, bool) {}
