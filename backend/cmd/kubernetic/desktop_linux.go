//go:build desktop && linux

package main

import _ "embed"

// icon_linux.png is desktop/icon.png, copied here by `make desktop-linux`
// (and ignored by git): a GTK window carries its own icon.
//
//go:embed icon_linux.png
var linuxIcon []byte

func init() {
	windowIcon = linuxIcon
	originIsTheWindow = true
}
