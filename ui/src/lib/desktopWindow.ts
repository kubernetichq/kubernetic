import { embedded } from "@/lib/frame"

/**
 * The desktop app's window (`cmd/kubernetic-portal/desktop.go`): on macOS it
 * has no title bar of its own, only the traffic lights over the page, so the
 * app draws the top of the window (`WindowBar`) and moves the window from it.
 * Nothing of Wails' runs in the page: the window says so in its user agent,
 * and is moved by the message its webview hands to Wails, as Wails' own
 * runtime sends it. Anywhere else (a browser, a box on another page, the
 * desktop app on another OS) the window is the browser's and this is off.
 */

/** What the app's window adds to its user agent: `desktopUserAgent` in desktop.go. */
const USER_AGENT = "KuberneticDesktop"

type Handler = { postMessage: (message: string) => void }

const handler = (): Handler | undefined =>
  (window as unknown as { webkit?: { messageHandlers?: { external?: Handler } } }).webkit?.messageHandlers?.external

/** Whether the app draws the window's top: in the desktop app on macOS. */
export const drawsWindowBar = (): boolean => !embedded() && navigator.userAgent.includes(USER_AGENT) && handler() !== undefined

/** Moves the window with the pointer, from the mouse down that started it until the button is let go. */
export const dragWindow = () => handler()?.postMessage("wails:drag")

/** Zooms the window, or as System Settings says a title bar's double-click does. */
export const titleBarDoubleClick = () => handler()?.postMessage("wails:drag:doubleclick")
