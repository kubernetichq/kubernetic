// Package web embeds the built UI. dist/ is ui/dist, copied in by make ui
// before the Go build; a binary built without it serves the API only.
package web

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var dist embed.FS

// UI is the built single-page app, rooted at its index.html.
func UI() fs.FS {
	sub, err := fs.Sub(dist, "dist")
	if err != nil {
		panic(err) // dist is embedded, so it always exists.
	}
	return sub
}
