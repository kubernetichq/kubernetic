import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "./index.css"
import { setBackend } from "./api/client"
import { fakeServer } from "./api/fake/server"
import { App, type AppControl } from "./app/App"
import { BOX_CLASS, ROOT_CLASS, setFrame, setFrameActive } from "./lib/frame"
import { hasBinding } from "./lib/useKeyShortcut"

/**
 * The demo as a package (`@harbur/kubernetic-portal-demo`, built by
 * `vite.embed.config.ts`): the whole app on the fake backend, in a box on
 * another page (the landing page), without an iframe. It brings its own React,
 * so the page's doesn't matter, and its own stylesheet, scoped to the box at
 * build time so neither page styles the other.
 */

/** The app's stylesheet, scoped to `.kp-demo`: `vite.embed.config.ts` puts it here. */
declare const __KP_DEMO_CSS__: string

export interface DemoOptions {
  /** Where the demo opens, as a path in the portal: `/` (the home Page) unless given. */
  path?: string
  /** The persona it opens as: alex (platform admin, the default), sam, jordan or morgan. */
  user?: string
  /** Dark (the default) or light. */
  theme?: "dark" | "light"
  /** How big the app is drawn, as a browser's zoom: 1 (the default), or 0.8 to fit more of it in the box. */
  zoom?: number
}

export interface NavigateOptions {
  /** The persona to see it as (alex, sam, jordan or morgan): the current one unless given. */
  user?: string
  /**
   * A shortcut to press once the screen is up, to show what it does: a key it
   * binds (`t` opens a terminal on a workload), pressed as soon as the screen
   * binds it, or `mod+k`, the command palette.
   */
  press?: string
}

/** The mounted demo, for the page to drive it (its own tabs for features, say). */
export interface Demo {
  /** Opens a path in the demo (`/p/argocd`, `/create/web-service`), at its top, closing any menu or terminal open. */
  navigate(path: string, options?: NavigateOptions): void
  /** Removes the demo, leaving the box as it was. */
  unmount(): void
}

const STYLE_ID = "kubernetic-portal-demo-css"
let mounted = false

/**
 * Renders the demo into `box`, which the page sizes (it needs a height): the
 * app's screen is the box. Everything the app would put on the page (dialogs,
 * menus, the sidebar) stays inside it, and its keyboard shortcuts work while
 * the focus is in it. It takes the scroll wheel only once clicked (the page
 * scrolls past it until then), as an embedded map does. Returns the `Demo`, to
 * navigate it and unmount it. One demo per page.
 */
export function mount(box: HTMLElement, { path = "/", user, theme = "dark", zoom = 1 }: DemoOptions = {}): Demo {
  if (mounted) throw new Error("kubernetic-portal-demo: already mounted on this page")
  mounted = true

  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement("style")
    style.id = STYLE_ID
    style.textContent = __KP_DEMO_CSS__
    document.head.appendChild(style)
  }

  const before = { style: box.getAttribute("style"), tabIndex: box.getAttribute("tabindex") }
  box.classList.add(BOX_CLASS)
  // Layout containment makes the box what fixed elements are placed in, as the window would be.
  box.style.contain = "layout paint"
  box.style.overflow = "hidden"
  // The app stops the page's overscroll (`html, body` in index.css, the box here): in a box, what
  // scrolls to its end hands the next scroll to the page instead.
  box.style.overscrollBehavior = "auto"
  box.style.outline = "none"
  if (getComputedStyle(box).position === "static") box.style.position = "relative"
  if (box.clientHeight === 0) box.style.height = "720px"
  // Clicking anywhere in it focuses it, so its keys are the app's.
  box.tabIndex = -1

  // The root scrolls as the page would, and carries the theme; overlays render into it.
  const root = document.createElement("div")
  root.className = `${ROOT_CLASS} ${theme === "dark" ? "dark " : ""}h-full overflow-auto bg-background text-foreground font-sans`
  // A click on nothing focusable focuses the root, the scroller: arrows, Space and Page Down scroll the app, not the page.
  root.tabIndex = -1
  root.style.outline = "none"
  const content = document.createElement("div")
  // Zoomed, the app is drawn smaller and has more of its own pixels in the box.
  if (zoom !== 1) root.style.zoom = String(zoom)
  root.appendChild(content)
  box.appendChild(root)
  setFrame({ box, root, zoom })

  // The screen is the box: what the app sizes by the viewport follows it, in its own pixels.
  const fit = () => {
    const h = `${box.clientHeight / zoom}px`
    for (const v of ["--screen-vh", "--screen-svh", "--screen-dvh"]) box.style.setProperty(v, h)
    box.style.setProperty("--screen-vw", `${box.clientWidth / zoom}px`)
  }
  fit()
  const size = new ResizeObserver(fit)
  size.observe(box)

  const releaseWheel = holdWheelUntilClicked(box, root)
  const releaseBody = keepBodyScrolling()
  const releaseScroll = keepPageInPlace(box)

  // What the page asks before the app is up waits for it: only the latest counts.
  let control: AppControl | undefined
  let queued: (() => void) | undefined
  const whenReady = (run: () => void) => {
    if (control) run()
    else queued = run
  }
  const onControl = (c: AppControl) => {
    control = c
    queued?.()
    queued = undefined
  }

  setBackend(fakeServer)
  const app = createRoot(content)
  app.render(
    <StrictMode>
      <App initialPath={path} initialUser={user} control={onControl} />
    </StrictMode>,
  )

  // A press waits for its screen: only the latest navigation's counts.
  let pressing: ReturnType<typeof setTimeout> | undefined
  const press = (key: string) => {
    const mod = key.startsWith("mod+")
    const k = mod ? key.slice(4) : key
    const fire = () => root.dispatchEvent(new KeyboardEvent("keydown", { key: k, metaKey: mod, ctrlKey: mod, bubbles: true }))
    const deadline = Date.now() + 8000
    const attempt = () => {
      if (mod || hasBinding(k)) fire()
      else if (Date.now() < deadline) pressing = setTimeout(attempt, 100)
    }
    // After the new screen has replaced the old one, which may bind the same key.
    pressing = setTimeout(attempt, 300)
  }

  // Menus, dialogs and the palette close on Escape, one at a time, the top one first.
  const closeLayers = () => {
    const open = () => root.querySelector("[role=dialog], [role=alertdialog], [role=menu], [role=listbox], [data-radix-popper-content-wrapper]")
    for (let i = 0; i < 5 && open(); i++) root.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
  }

  const navigate = (to: string, { user: as, press: key }: NavigateOptions = {}) =>
    whenReady(() => {
      clearTimeout(pressing)
      closeLayers()
      control!.closeTerminals()
      if (as) control!.switchUser(as)
      control!.navigate(to)
      root.scrollTop = 0
      if (key) press(key)
    })

  const unmount = () => {
    clearTimeout(pressing)
    app.unmount()
    releaseWheel()
    releaseBody()
    releaseScroll()
    size.disconnect()
    setFrame(undefined)
    root.remove()
    box.classList.remove(BOX_CLASS)
    if (before.style === null) box.removeAttribute("style")
    else box.setAttribute("style", before.style)
    if (before.tabIndex === null) box.removeAttribute("tabindex")
    else box.setAttribute("tabindex", before.tabIndex)
    mounted = false
  }
  return { navigate, unmount }
}

/** Pixels per wheel `deltaMode`: pixels, lines, pages. */
const wheelUnit = (e: WheelEvent) => (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1)

/**
 * Until the box is clicked (or tabbed into), the wheel over it scrolls the page,
 * not the demo, so the page never gets stuck under the pointer; a hint says to
 * click. Clicking outside it hands the wheel back to the page. A touch only
 * counts once it's a tap, so a swipe over the demo doesn't take it either.
 * Returns what removes the listeners. `data-active` on the box says which it is.
 */
function holdWheelUntilClicked(box: HTMLElement, root: HTMLElement): () => void {
  let active = false
  const setActive = (a: boolean) => {
    active = a
    setFrameActive(a)
    box.dataset.active = String(a)
    if (a) hint.style.opacity = "0"
  }

  const hint = document.createElement("div")
  hint.textContent = "Click to use the demo"
  Object.assign(hint.style, {
    position: "absolute", left: "50%", transform: "translate(-50%, -50%)", zIndex: "2147483647",
    padding: "8px 14px", borderRadius: "9999px", boxShadow: "0 4px 16px rgb(0 0 0 / 25%)",
    font: "500 13px/1.4 system-ui, sans-serif", pointerEvents: "none", opacity: "0", transition: "opacity 200ms",
  })
  box.appendChild(hint)
  let hideHint: ReturnType<typeof setTimeout> | undefined

  const onWheel = (e: WheelEvent) => {
    if (active || e.ctrlKey) return // ctrl+wheel is the browser's zoom
    e.preventDefault()
    const unit = wheelUnit(e)
    window.scrollBy({ left: e.deltaX * unit, top: e.deltaY * unit, behavior: "instant" })
    // In the middle of what's on screen of the box, which may be partly scrolled off.
    const r = box.getBoundingClientRect()
    const visible = [Math.max(r.top, 0), Math.min(r.bottom, window.innerHeight)]
    hint.style.top = `${(visible[0] + visible[1]) / 2 - r.top}px`
    // Against the demo's theme, which its user menu can switch: light on dark, dark on light.
    const dark = root.classList.contains("dark")
    hint.style.background = dark ? "rgb(255 255 255 / 92%)" : "rgb(0 0 0 / 75%)"
    hint.style.color = dark ? "rgb(23 23 23)" : "white"
    hint.style.opacity = "1"
    clearTimeout(hideHint)
    hideHint = setTimeout(() => (hint.style.opacity = "0"), 1200)
  }
  const onPointerDown = (e: PointerEvent) => {
    const inside = e.target instanceof Node && box.contains(e.target)
    if (!inside) setActive(false)
    else if (e.pointerType !== "touch") setActive(true)
  }
  const onClick = (e: MouseEvent) => e.target instanceof Node && box.contains(e.target) && setActive(true)
  const onFocusIn = () => setActive(true)
  // The keys that scroll, and which way. What the app didn't take (its own arrows, a field's keys)
  // scrolls the root; where the root can't go that way, nothing moves, rather than the page.
  const onKeyDown = (e: KeyboardEvent) => {
    if (!active || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
    if (!(e.target === root || e.target === box)) return
    const down = ["ArrowDown", "PageDown", "End"].includes(e.key) || (e.key === " " && !e.shiftKey)
    const up = ["ArrowUp", "PageUp", "Home"].includes(e.key) || (e.key === " " && e.shiftKey)
    if (!down && !up) return
    const canScroll = down ? root.scrollTop + root.clientHeight < root.scrollHeight - 1 : root.scrollTop > 0
    if (!canScroll) e.preventDefault()
  }

  setActive(false)
  box.addEventListener("wheel", onWheel, { passive: false, capture: true })
  box.addEventListener("focusin", onFocusIn)
  box.addEventListener("keydown", onKeyDown)
  document.addEventListener("pointerdown", onPointerDown, true)
  document.addEventListener("click", onClick, true)
  return () => {
    clearTimeout(hideHint)
    box.removeEventListener("wheel", onWheel, { capture: true })
    box.removeEventListener("focusin", onFocusIn)
    box.removeEventListener("keydown", onKeyDown)
    document.removeEventListener("pointerdown", onPointerDown, true)
    document.removeEventListener("click", onClick, true)
    hint.remove()
    delete box.dataset.active
  }
}

/**
 * Dialogs and menus lock the page's scroll while open (react-remove-scroll,
 * under Radix): `data-scroll-locked` on the body, which a stylesheet it adds
 * turns into no overflow and a new margin. On the page around the box, that
 * moves the page. The attribute is taken off as it's set, so the stylesheet
 * never applies; the lock counts from it, and counts from nothing as well.
 */
function keepBodyScrolling(): () => void {
  const attribute = "data-scroll-locked"
  const strip = () => document.body.hasAttribute(attribute) && document.body.removeAttribute(attribute)
  const observer = new MutationObserver(strip)
  observer.observe(document.body, { attributes: true, attributeFilter: [attribute] })
  return () => observer.disconnect()
}

/**
 * What the app scrolls into view (a menu's selected item, a control focus goes
 * back to) scrolls everything around it, the page too: `scrollIntoView` and
 * `focus` on an element in the box leave the page where it was. The panes in
 * the box still scroll; the page's scrollers are put back before it's drawn.
 */
function keepPageInPlace(box: HTMLElement): () => void {
  // The page's scrollers around the box: its ancestors, and the document.
  const around = () => {
    const els: Element[] = []
    for (let el = box.parentElement; el; el = el.parentElement) if (el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth) els.push(el)
    if (document.scrollingElement && !els.includes(document.scrollingElement)) els.push(document.scrollingElement)
    return els
  }
  const inPlace = <A extends unknown[], R>(original: (this: Element, ...args: A) => R) =>
    function (this: Element, ...args: A): R {
      if (!box.contains(this)) return original.apply(this, args)
      const kept = around().map((el) => [el, el.scrollTop, el.scrollLeft] as const)
      try {
        return original.apply(this, args)
      } finally {
        for (const [el, top, left] of kept) if (el.scrollTop !== top || el.scrollLeft !== left) el.scrollTo({ top, left, behavior: "instant" })
      }
    }
  const { focus } = HTMLElement.prototype
  const { scrollIntoView } = Element.prototype
  HTMLElement.prototype.focus = inPlace(focus) as typeof focus
  Element.prototype.scrollIntoView = inPlace(scrollIntoView) as typeof scrollIntoView
  return () => {
    HTMLElement.prototype.focus = focus
    Element.prototype.scrollIntoView = scrollIntoView
  }
}
