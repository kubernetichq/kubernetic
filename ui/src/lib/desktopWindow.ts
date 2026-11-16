import { embedded, pageScrollers, setPageInBox } from "@/lib/frame"

/**
 * The desktop app's window (`cmd/kubernetic/desktop.go`): on macOS it
 * has no title bar of its own, only the traffic lights over the page, so the
 * app draws the top of the window (`WindowBar`) and moves the window from it.
 * Nothing of Wails' runs in the page: the window says so in its user agent,
 * and is moved by the message its webview hands to Wails, as Wails' own
 * runtime sends it. On Windows and Linux the window keeps its own title bar and
 * the page is as in a browser, but for links elsewhere, which WebView2 and
 * WebKitGTK hand over the same way. Anywhere else (a browser, a box on another
 * page) this is off.
 */

/** What the app's window adds to its user agent: `desktopUserAgent` in desktop.go. */
const USER_AGENT = "KuberneticDesktop"

type Handler = { postMessage: (message: string) => void }

const page = window as unknown as { webkit?: { messageHandlers?: { external?: Handler } }; chrome?: { webview?: Handler } }

/** WebKit's way to the app, macOS'. Other WebKit apps have one too: the user agent tells this one. */
const webKit = (): Handler | undefined => (navigator.userAgent.includes(USER_AGENT) ? page.webkit?.messageHandlers?.external : undefined)

/** WebView2's way to the app, Windows'. A browser has `chrome`, never `chrome.webview`. */
const webView2 = (): Handler | undefined => page.chrome?.webview

/**
 * WebKitGTK's way to the app, Linux'. Wails can't set its user agent there, but
 * the handler is only there in an app that registered it: no browser has it.
 */
const webKitGTK = (): Handler | undefined =>
  /\bLinux\b/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent) ? page.webkit?.messageHandlers?.external : undefined

const handler = (): Handler | undefined => (embedded() ? undefined : (webKit() ?? webView2() ?? webKitGTK()))

/** Whether this is the desktop app's window, whose webview opens no tabs or windows of its own. */
export const inDesktopApp = (): boolean => handler() !== undefined

/** Whether the app draws the window's top: in the desktop app on macOS. */
export const drawsWindowBar = (): boolean => !embedded() && webKit() !== undefined

/** Moves the window with the pointer, from the mouse down that started it until the button is let go. */
export const dragWindow = () => handler()?.postMessage("wails:drag")

/** Zooms the window, or as System Settings says a title bar's double-click does. */
export const titleBarDoubleClick = () => handler()?.postMessage("wails:drag:doubleclick")

/** What asks the app to open a link in the browser: `openMessage` in desktop.go. */
const OPEN = "kubernetic:open:"

/** A link elsewhere than the portal, which the browser has to open: http(s), on another origin. */
const elsewhere = (href: string): URL | undefined => {
  try {
    const url = new URL(href, location.href)
    return (url.protocol === "http:" || url.protocol === "https:") && url.origin !== location.origin ? url : undefined
  } catch {
    return undefined
  }
}

/**
 * Opens a link in a new tab: in the desktop app, in the user's browser, since
 * its window opens none (`window.open` there does nothing). A page of the
 * portal's own stays in a tab here: the browser holds no session for it.
 */
export function openInBrowser(href: string) {
  const url = elsewhere(href)
  if (url && inDesktopApp()) handler()!.postMessage(OPEN + url.href)
  else window.open(href, "_blank", "noopener,noreferrer")
}

/**
 * In the desktop app, links elsewhere that would open a tab (`target="_blank"`:
 * a port forward, a link in a description or a cell) open in the browser
 * instead. Run once at start; does nothing anywhere else.
 */
export function openLinksInBrowser() {
  if (!inDesktopApp()) return
  document.addEventListener(
    "click",
    (e) => {
      if (e.defaultPrevented || e.button !== 0) return
      const a = (e.target as Element | null)?.closest?.("a[href]")
      if (!(a instanceof HTMLAnchorElement) || a.target !== "_blank") return
      const url = elsewhere(a.href)
      if (!url) return
      e.preventDefault()
      handler()!.postMessage(OPEN + url.href)
    },
    true,
  )
}


/**
 * In the desktop app the page scrolls in a box, never the document: WebKit
 * bounces the document past its end under the keyboard, whatever
 * `overscroll-behavior` says, and the app turns off the bounce of any box that
 * scrolls (`stopRubberBanding` in desktop.go). The box is the screen's column,
 * the details panel beside it apart (index.css, under `data-page-box`), and
 * what scrolls the page goes through `lib/frame.ts`, which scrolls the box.
 *
 * The keys scroll what has the focus, and with nothing focused WebKit scrolls
 * the document, which doesn't. So the column takes the focus (focusable, so a
 * click on what takes none in it gives it the column), and a key typed with
 * nothing focused gives it the column first. Run once, before the app renders.
 */
export function scrollInBox() {
  if (!drawsWindowBar()) return
  document.documentElement.toggleAttribute("data-page-box", true)
  setPageInBox()
  document.body.tabIndex = -1
  window.addEventListener(
    "keydown",
    () => {
      if (!document.activeElement || document.activeElement === document.body) pageScrollers()[0].focus({ preventScroll: true })
    },
    true,
  )
}
