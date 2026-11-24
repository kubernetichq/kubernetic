//go:build desktop && windows

package main

// On Windows the window has no frame: the page draws its top as on macOS,
// tabs and all, with the window's buttons (minimise, maximise, close) at its
// right, and resizes it from its edges (ui/src/lib/desktopWindow.ts).
func init() {
	frameless = true
}
