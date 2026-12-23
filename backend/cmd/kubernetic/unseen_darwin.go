//go:build desktop

package main

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework Cocoa
#import <Cocoa/Cocoa.h>

static void setAlpha(void *window, double alpha) {
	[(NSWindow *)window setAlphaValue:alpha];
}
*/
import "C"

import "github.com/wailsapp/wails/v3/pkg/application"

// setUnseen makes a window transparent, or lets it be seen. It is on the
// screen all the same: WebKit draws nothing in the page of a hidden one, which
// would then paint only once shown.
func setUnseen(w application.Window, unseen bool) {
	application.InvokeSync(func() {
		p := w.NativeWindow()
		if p == nil {
			return // Closed meanwhile.
		}
		alpha := 1.0
		if unseen {
			alpha = 0
		}
		C.setAlpha(p, C.double(alpha))
	})
}
