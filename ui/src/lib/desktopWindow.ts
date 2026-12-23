import { embedded } from "@/lib/frame"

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

/** Closes the window, and with the last one the app. */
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

/** What asks the app about tabs moving between its windows: `tabsMessage` in desktop_tabs.go. */
const TABS_ASK = "kubernetic:tabs:"

/** What the app dispatches on the page about them: `tabsEvent` there. */
const TABS_TOLD = "kubernetic:tabs"

const askTabs = (message: object) => handler()?.postMessage(TABS_ASK + JSON.stringify(message))

/** A tab dragged out of the window's top: where the pointer is, and how tall the top is. */
type TabDrag = { x: number; y: number; bar: number }

let lastSeq = 0
/** Orders a drag's messages, which the app may get out of order: later ones are higher, after a reload too. */
const seq = () => (lastSeq = Math.max(lastSeq + 1, Date.now()))

/** Follows a tab dragged out of the window: the window whose top it is over shows where it would go. */
export const dragTab = (at: TabDrag) => askTabs({ type: "drag", seq: seq(), ...at })

/** The dragged tab is back in the window's top, or let go of: no window shows it any more. */
export const endTabDrag = () => askTabs({ type: "end", seq: seq() })

/** The tab is let go of outside the window's top: the app says where it goes (`dropped`). A window's `only` tab takes the window along. */
export const dropTab = (tab: string, only: boolean, at: TabDrag) => askTabs({ type: "drop", seq: seq(), tab, only, ...at })

/** The page's background as red, green and blue, whatever color space the Theme names it in; undefined where it can't be told. */
export function pageColor(): number[] | undefined {
  const ctx = document.createElement("canvas").getContext("2d")
  if (!ctx) return undefined
  ctx.fillStyle = getComputedStyle(document.body).backgroundColor
  ctx.fillRect(0, 0, 1, 1)
  return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3)
}

/** Opens a window of the app, `color` until its page paints, which reads its tabs under `name` (`lib/tabs.ts`): with `at` on the screen under the first, else beside this window. */
export const openAppWindow = (name: string, color: number[] | undefined, at?: { x: number; y: number }) => askTabs({ type: "open", window: name, bar: windowBarHeight(), color, ...at })

/** Frames until what a first render measures (a chart's width) is drawn too. */
const PAINTED_FRAMES = 3

/** The page starts with what another window handed it: until it is painted nothing fades or slides in (`data-unseen`, index.css). */
export const startUnseen = () => void (document.documentElement.dataset.unseen = "")

/** Tells the app the page has something to show, once it is painted: a window torn off is not seen until then (`setUnseen` in desktop_tabs.go). */
export function sayPainted() {
  if (!drawsWindowBar()) return
  let left = PAINTED_FRAMES
  const frame = () => {
    if (left--) return requestAnimationFrame(frame)
    delete document.documentElement.dataset.unseen
    handler()?.postMessage(WINDOW + "painted")
  }
  frame()
}

/** Gives tabs to the window `to`, at `x` of its top, else after its own; `close` when they were all this one had. */
export const giveTabs = (to: string, tabs: unknown[], close: boolean, x?: number) => askTabs({ type: "join", to, tabs, close, x })

/** Brings every other window's tabs into this one. */
export const mergeWindows = () => askTabs({ type: "gather" })

/** `--window-bar`, in pixels. */
export const windowBarHeight = () => document.querySelector("[data-window-top]")?.getBoundingClientRect().height ?? 40

/** What the app tells a window about tabs. */
export type TabsTold =
  /** A tab of another window is over this one's top, at `x`; none any more without it. */
  | { type: "over"; x?: number }
  /** What becomes of the tab let go of: `to` another window, at `x` of its top, else a window of its own at a point of the screen. */
  | { type: "dropped"; tab: string; to?: string; x: number; y?: number }
  /** Tabs another window gave, to go at `x`, else after this one's. */
  | { type: "join"; tabs: unknown; x?: number }
  /** Another window takes all of this one's. */
  | { type: "leave"; to: string }
  /** Another window was closed. */
  | { type: "closed"; window: string }

/**
 * Calls `told` with what the app tells this window about tabs; returns what
 * stops it. It says the page is ready (see `onAboutRequest`), as a window may
 * open on a screen without About (the Studio's).
 */
export function onTabsTold(told: (e: TabsTold) => void): () => void {
  const on = (e: Event) => told((e as CustomEvent<TabsTold>).detail)
  window.addEventListener(TABS_TOLD, on)
  sayReady()
  return () => window.removeEventListener(TABS_TOLD, on)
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

/** What its Kubernetic > Check for Updates… does: `checkUpdatesEvent` in desktop.go. */
const CHECK_UPDATES = "kubernetic:check-updates"

let aboutListens = false
/** The app's request for About that came while no screen had it, for the next that does. */
let aboutAsked: string | undefined

let ready = false
/** Lets the app run scripts in the page, which Wails holds back until then. */
function sayReady() {
  if (ready) return
  ready = true
  for (const event of [ABOUT, CHECK_UPDATES]) window.addEventListener(event, () => !aboutListens && (aboutAsked = event))
  handler()?.postMessage("wails:runtime:ready")
}

/**
 * Calls `open` when the desktop app asks for the About dialog, from its menu,
 * and `checkUpdates` when it asks for a check for updates, which About shows.
 * Returns what stops listening; does nothing outside the app.
 *
 * The app reaches the page by running a script in it (`askPage` in
 * desktop.go), which Wails holds back until the page says it is ready, as
 * its own runtime would (`wails:runtime:ready`): so the page says so once it
 * listens, and a menu click from before then reaches it now, as does one from
 * while the screen had no About.
 */
export function onAboutRequest(open: () => void, checkUpdates: () => void): () => void {
  if (!inDesktopApp()) return () => {}
  window.addEventListener(ABOUT, open)
  window.addEventListener(CHECK_UPDATES, checkUpdates)
  aboutListens = true
  sayReady()
  if (aboutAsked) (aboutAsked === ABOUT ? open : checkUpdates)()
  aboutAsked = undefined
  return () => {
    aboutListens = false
    window.removeEventListener(ABOUT, open)
    window.removeEventListener(CHECK_UPDATES, checkUpdates)
  }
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

