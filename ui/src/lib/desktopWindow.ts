import { embedded, pageScrollers, setPageInBox } from "@/lib/frame"

/**
 * The desktop app's window (`cmd/kubernetic/desktop.go`): on macOS it
 * has no title bar of its own, only the traffic lights over the page, so the
 * app draws the top of the window (`WindowBar`) and moves the window from it.
 * Nothing of Wails' runs in the page: the window says so in its user agent,
 * and is moved by the message its webview hands to Wails, as Wails' own
 * runtime sends it. On Windows the window has no frame at all (`frameless` in
 * desktop.go): the app draws its top the same way, with the window's buttons
 * at its right (`WindowControls`), and resizes the window from its edges
 * (`resizeFromEdges`). On Linux the window keeps its own title bar and the
 * page is as in a browser, but for links elsewhere, which WebKitGTK hands over
 * the same way. Anywhere else (a browser, a box on another page) this is off.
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

/** Whether the window is macOS': its traffic lights are over the bar's left. */
export const macWindow = (): boolean => !embedded() && webKit() !== undefined

/** Whether the window is Windows', which has no frame: the bar draws its buttons and the page resizes it. */
export const framelessWindow = (): boolean => !embedded() && webView2() !== undefined

/** Whether the app draws the window's top: in the desktop app on macOS and Windows. */
export const drawsWindowBar = (): boolean => macWindow() || framelessWindow()

/** Moves the window with the pointer, from the mouse down that started it until the button is let go. */
export const dragWindow = () => handler()?.postMessage("wails:drag")

/** What a button of the window asks the app: `windowMessage` in desktop.go. */
const WINDOW = "kubernetic:window:"

/** Minimises the window. */
export const minimiseWindow = () => handler()?.postMessage(WINDOW + "minimise")

/** Maximises the window, or restores it when it is. */
export const toggleMaximiseWindow = () => handler()?.postMessage(WINDOW + "maximise")

/** Closes the window, and with it the app. */
export const closeWindow = () => handler()?.postMessage(WINDOW + "close")

/**
 * A title bar's double-click: on macOS what System Settings says (zoom, by
 * default), on Windows maximise or restore, which Wails leaves to the page.
 */
export const titleBarDoubleClick = () => (framelessWindow() ? toggleMaximiseWindow() : handler()?.postMessage("wails:drag:doubleclick"))

/**
 * Whether the window is maximised, as far as the page can tell: it covers the
 * screen's work area. On Windows a maximised window reaches past it by its
 * hidden border, hence at least.
 */
export const windowMaximised = () => window.outerWidth >= window.screen.availWidth && window.outerHeight >= window.screen.availHeight

/** How far in from the window's edge a press resizes it, and from a corner both ways, as Wails' own runtime does. */
const EDGE = 5
const CORNER = 15

/** The edge of the window at a point, as `wails:resize:` names it, or none. */
function edgeAt(x: number, y: number): string | undefined {
  // A scrollbar at the edge takes the pointer there: the edge is just inside it.
  const right = document.documentElement.clientWidth
  const bottom = window.innerHeight - Math.max(0, window.innerHeight - document.documentElement.clientHeight)
  const near = (d: number, by: number) => d >= 0 && d < by
  const [l, r, t, b] = [near(x, CORNER), near(right - x, CORNER), near(y, CORNER), near(bottom - y, CORNER)]
  if (r && b) return "se-resize"
  if (l && b) return "sw-resize"
  if (l && t) return "nw-resize"
  if (t && r) return "ne-resize"
  if (near(x, EDGE)) return "w-resize"
  if (near(y, EDGE)) return "n-resize"
  if (near(bottom - y, EDGE)) return "s-resize"
  if (near(right - x, EDGE)) return "e-resize"
  return undefined
}

/**
 * Resizes the frameless window from its edges, as a frame would: near one
 * the pointer says which way (`data-resize-edge`, index.css), and a press
 * there hands the window to Windows to resize, before the page sees it. Not
 * while it is maximised. Run once at start; does nothing but in the Windows
 * app.
 */
export function resizeFromEdges() {
  if (!framelessWindow()) return
  const root = document.documentElement
  let edge: string | undefined
  window.addEventListener(
    "mousemove",
    (e) => {
      // Not while a button is down: a drag that crosses an edge isn't a resize.
      const next = e.buttons || windowMaximised() ? undefined : edgeAt(e.clientX, e.clientY)
      if (next === edge) return
      edge = next
      if (edge) root.dataset.resizeEdge = edge
      else delete root.dataset.resizeEdge
    },
    true,
  )
  window.addEventListener(
    "mousedown",
    (e) => {
      if (!edge || e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      handler()?.postMessage("wails:resize:" + edge)
      edge = undefined
      delete root.dataset.resizeEdge
    },
    true,
  )
}

/** What asks the app to save a file: `saveMessage` in desktop.go. */
const SAVE = "kubernetic:save:"

/**
 * In the desktop app, saves a file the page made through the app's own save
 * dialog, since its webview downloads nothing; false anywhere else.
 */
export function saveInApp(name: string, content: string): boolean {
  const h = handler()
  if (!h) return false
  h.postMessage(SAVE + JSON.stringify({ name, content }))
  return true
}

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

/** What the app's own "About Kubernetic" (macOS' app menu) dispatches on the page: `aboutEvent` in desktop.go. */
const ABOUT = "kubernetic:about"

/**
 * Calls `open` when the desktop app asks for the About dialog, from its menu.
 * Returns what stops listening; does nothing outside the app.
 *
 * The app reaches the page by running a script in it (`showAbout` in
 * desktop.go), which Wails holds back until the page says it is ready, as
 * its own runtime would (`wails:runtime:ready`): so the page says so once it
 * listens, and a menu click from before then reaches it now.
 */
export function onAboutRequest(open: () => void): () => void {
  if (!inDesktopApp()) return () => {}
  window.addEventListener(ABOUT, open)
  handler()?.postMessage("wails:runtime:ready")
  return () => window.removeEventListener(ABOUT, open)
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
 * scrolls (`stopRubberBanding` in desktop.go). On Windows, where nothing
 * bounces, the document's scrollbar would run up beside the bar, over its
 * close button. The box is the card's page under its top bar, so its scrollbar
 * is the card's, the details panel beside it apart (index.css, under
 * `data-page-box`), and
 * what scrolls the page goes through `lib/frame.ts`, which scrolls the box.
 *
 * The keys scroll what has the focus, and with nothing focused WebKit scrolls
 * the document, which doesn't. So the box takes the focus (focusable, so a
 * click on what takes none in it gives it the box), and a key typed with
 * nothing focused gives it the box first. Run once, before the app renders.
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
