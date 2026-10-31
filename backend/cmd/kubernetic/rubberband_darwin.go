//go:build desktop

package main

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework Cocoa -framework WebKit
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <objc/message.h>

// The boxes that scroll in the window's page (a table) stop bouncing past
// their ends, as they don't in a browser, where WebKit's bounce moves a
// table's sticky header with its rows. A WebKit feature, private
// (WKPreferences' _features), so
// each step is looked up, and a WebKit without it keeps the bounce. Wails'
// window holds its webview as `webView`. Says whether it is off.
static bool stopRubberBanding(void *window) {
	id w = (id)window;
	if (![w respondsToSelector:@selector(webView)]) return false;
	WKWebView *view = ((id (*)(id, SEL))objc_msgSend)(w, @selector(webView));
	SEL features = NSSelectorFromString(@"_features");
	SEL setFeature = NSSelectorFromString(@"_setEnabled:forFeature:");
	SEL isFeature = NSSelectorFromString(@"_isEnabledForFeature:");
	WKPreferences *prefs = view.configuration.preferences;
	if (![WKPreferences respondsToSelector:features] || ![prefs respondsToSelector:setFeature] || ![prefs respondsToSelector:isFeature]) return false;
	for (id f in ((NSArray * (*)(id, SEL))objc_msgSend)([WKPreferences class], features)) {
		if (![[f valueForKey:@"key"] isEqual:@"RubberBandingForSubScrollableRegionsEnabled"]) continue;
		((void (*)(id, SEL, BOOL, id))objc_msgSend)(prefs, setFeature, NO, f);
		return !((BOOL (*)(id, SEL, id))objc_msgSend)(view.configuration.preferences, isFeature, f);
	}
	return false;
}
*/
import "C"

import (
	"log/slog"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// stopRubberBanding keeps what scrolls in the window's page from bouncing
// past its ends: set once its webview has loaded the page. The page itself
// still bounces under the keyboard: WebKit's switch for that
// (_setRubberBandingEnabled:) doesn't reach its keyboard scrolling.
func stopRubberBanding(w *application.WebviewWindow) {
	w.OnWindowEvent(events.Mac.WebViewDidFinishNavigation, func(*application.WindowEvent) {
		application.InvokeSync(func() {
			if p := w.NativeWindow(); p == nil || !C.stopRubberBanding(p) {
				slog.Warn("what scrolls in the page still bounces past its ends: WebKit's switch for it isn't there")
			}
		})
	})
}
