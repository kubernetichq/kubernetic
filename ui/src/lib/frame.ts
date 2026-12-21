/**
 * Where the app runs: the whole page (the portal, the demo site, Storybook), or
 * a box on someone else's page (`embed.tsx`, the demo on the landing page).
 * Everything page-wide goes through here: the element that carries the theme,
 * where overlays render, how big the screen is, which keys are the app's.
 * On the whole page each answer is the document's, as it always was.
 */

/** The classes on the box and on the root inside it, which the embedded stylesheet is scoped to. */
export const BOX_CLASS = "kp-demo"
export const ROOT_CLASS = "kp-root"

type Frame = {
  /** The box: fixed elements (sidebar, sheets, dialogs) are positioned in it. */
  box: HTMLElement
  /** Inside the box: carries `dark` and the theme's variables, scrolls as the page would, holds overlays. */
  root: HTMLElement
  /**
   * The root's CSS `zoom` (1 unless the page shrinks the demo to fit): the app's
   * lengths are its own pixels, the box's and the pointer's are the page's.
   */
  zoom: number
}

let frame: Frame | undefined
/**
 * On the whole page, whether the page scrolls in a box, not the document
 * (`scrollInBox`): wherever the app is the page, the browser and the desktop
 * app alike. The box is the card's page under its top bar
 * (`data-page-scroller`, AppShell's), so the bar and the details panel beside
 * it stay and its scrollbar is the card's, else the body. Looked up when asked:
 * it is there before the screen's own effects run, which a ref on it is not.
 * Storybook renders the app without it, and the window scrolls there.
 */
let inBox = false
/** Whether the box was clicked (or tabbed into) since the last click outside it. */
let active = false

export function setFrame(f: Frame | undefined) {
  frame = f
  active = false
}

/**
 * The page scrolls in a box, never the document: the card's page under its top
 * bar, so the scrollbar is the card's, not the window's, and the bar, the
 * sidebar and the details panel beside it stay put (index.css, under
 * `data-page-box`). In the desktop app it also keeps WebKit from bouncing the
 * document past its end under the keyboard, whatever `overscroll-behavior`
 * says (the app turns off the bounce of any box that scrolls:
 * `stopRubberBanding` in desktop.go). What scrolls the page goes through here,
 * which scrolls the box.
 *
 * The keys scroll what has the focus, and with nothing focused the browser
 * scrolls the document, which doesn't. So the box takes the focus (focusable,
 * so a click on what takes none in it gives it the box), and a key typed with
 * nothing focused gives it the box first. Run once, before the app renders,
 * where the app is the whole page (`main.tsx`).
 */
export function scrollInBox() {
  if (frame) return
  document.documentElement.toggleAttribute("data-page-box", true)
  inBox = true
  document.body.tabIndex = -1
  window.addEventListener(
    "keydown",
    () => {
      if (!document.activeElement || document.activeElement === document.body) pageScrollers()[0].focus({ preventScroll: true })
    },
    true,
  )
}

/** What scrolls as the page when it isn't the window: the box's root, or the card's page, else the body. */
const pageBox = (): HTMLElement | undefined =>
  frame?.root ?? (inBox ? (document.querySelector<HTMLElement>("[data-page-scroller]") ?? document.body) : undefined)

/** Whether the page scrolls in a box of the app's own (the card's page takes the focus, for the keys). */
export const pageInBox = () => inBox && !frame

/** Set by `embed.tsx` as the box is clicked into and out of. */
export function setFrameActive(a: boolean) {
  active = a
}

/**
 * Whether what has the focus (`el`, or an event's target) is the app's. In a
 * box: inside it, or nothing (the body) while the box is active, as after a
 * link it followed unmounted and the focus fell to the body.
 */
function ours(el: EventTarget | null) {
  if (!frame) return true
  if (el instanceof Node && frame.box.contains(el)) return true
  return active && (el === document.body || el === document.documentElement || el === null)
}

/** Whether the app is a box on another page, so the document (title, URL) isn't its own. */
export const embedded = () => frame !== undefined

/** The root's CSS `zoom`: what a length measured on the page (a rect, the pointer) is divided by to be the app's. */
export const frameZoom = () => frame?.zoom ?? 1

/** The element the `dark` class and theme variables go on. */
export const themeRoot = (): HTMLElement => frame?.root ?? document.documentElement

/**
 * What a Theme's stylesheet selects, doubled to outrank `index.css`: in a box,
 * under the scope `vite.embed.config.ts` gives its rules (`.kp-demo:not(#kp)`).
 */
export const themeSelector = () => (frame ? `.${BOX_CLASS}:not(#kp) .${ROOT_CLASS}.${ROOT_CLASS}` : ":root:root")

/** The elements that scroll as the page: locked while something fills the screen. */
export const pageScrollers = (): HTMLElement[] => {
  const box = pageBox()
  return box ? [box] : [document.documentElement, document.body]
}

/**
 * Scrolls the page by `dy`, in the page's pixels (as rects are measured): the
 * window, or in a box its root, never the page the box is on; or the body.
 */
export function scrollPageBy(dy: number) {
  const box = pageBox()
  if (box) box.scrollTop += dy / frameZoom()
  else window.scrollBy({ top: dy, behavior: "instant" })
}

/** Listens to the page scrolling: the window, the box's root, or the body. */
export function onPageScroll(handler: () => void) {
  const target: HTMLElement | Window = pageBox() ?? window
  target.addEventListener("scroll", handler, { passive: true })
  return () => target.removeEventListener("scroll", handler)
}

/** Where portals render (dialogs, menus, tooltips): undefined is Radix's default, the body. */
export const portalContainer = (): HTMLElement | undefined => frame?.root

/** The screen's height and width, in the app's pixels: the window's, or the box's. */
export const screenHeight = () => (frame ? frame.box.clientHeight / frame.zoom : inBox ? pageBox()!.clientHeight : window.innerHeight)
export const screenWidth = () => (frame ? frame.box.clientWidth / frame.zoom : window.innerWidth)
/** From a pointer's `clientX` to the screen's right edge, in the app's pixels (a panel dragged wider). */
export const widthFromRight = (clientX: number) =>
  frame ? (frame.box.getBoundingClientRect().right - clientX) / frame.zoom : window.innerWidth - clientX
/** From the screen's left edge to a pointer's `clientX`, in the app's pixels (the sidebar dragged wider). */
export const widthFromLeft = (clientX: number) => (frame ? (clientX - frame.box.getBoundingClientRect().left) / frame.zoom : clientX)

/**
 * What holds the page's content, which grows with it: the body, or the app's
 * element in the root, or in the body when that scrolls (and so doesn't grow).
 */
export const pageContent = (): HTMLElement => (pageBox()?.firstElementChild as HTMLElement | null) ?? document.body

/** Where `el` starts on the page, as the page scrolled to its top. */
export function pageTop(el: HTMLElement) {
  const box = pageBox()
  if (!box) return el.getBoundingClientRect().top + window.scrollY
  return (el.getBoundingClientRect().top - box.getBoundingClientRect().top) / frameZoom() + box.scrollTop
}

/** How tall the page is, in the app's pixels: what it scrolls through, the screen included. */
export const pageHeight = () => (pageBox() ?? document.documentElement).scrollHeight

/**
 * How much taller something on the page can grow before the page scrolls,
 * in the app's pixels: less than 0 by how much it scrolls now. The page past
 * the screen, less what the card's content (`data-page-content`) has spare
 * under the screen it holds, which is as tall as it reaches on its own.
 * The same however tall `el` is now, so what sizes by it settles at once.
 */
export function roomBelow(el: HTMLElement): number {
  const content = el.closest<HTMLElement>("[data-page-content]")
  const last = content?.lastElementChild
  let spare = 0
  if (content && last) {
    const pad = parseFloat(getComputedStyle(content).paddingBottom) || 0
    spare = Math.max(0, (content.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom) / frameZoom() - pad)
  }
  return screenHeight() - pageHeight() + spare
}

/** Whether the focus is the app's to move: always on the whole page, in a box only while it's ours. */
export const focusIsOurs = () => ours(document.activeElement)

/**
 * Listens to keys on the window, as the app's shortcuts do, but in a box only
 * to those typed while the focus is in it: the page around it keeps its own.
 */
export function onWindowKey(handler: (e: KeyboardEvent) => void) {
  const listener = (e: KeyboardEvent) => {
    if (!ours(e.target)) return
    handler(e)
  }
  window.addEventListener("keydown", listener)
  return () => window.removeEventListener("keydown", listener)
}
