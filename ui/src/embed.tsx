import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "./index.css"
import { setBackend } from "./api/client"
import { fakeServer } from "./api/fake/server"
import { App } from "./app/App"
import { BOX_CLASS, ROOT_CLASS, setFrame, setFrameActive } from "./lib/frame"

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
}

const STYLE_ID = "kubernetic-portal-demo-css"
let mounted = false

/**
 * Renders the demo into `box`, which the page sizes (it needs a height): the
 * app's screen is the box. Everything the app would put on the page (dialogs,
 * menus, the sidebar) stays inside it, and its keyboard shortcuts work while
 * the focus is in it. It takes the scroll wheel only once clicked (the page
 * scrolls past it until then), as an embedded map does. Returns what unmounts
 * it. One demo per page.
 */
export function mount(box: HTMLElement, { path = "/", user, theme = "dark" }: DemoOptions = {}): () => void {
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
  const content = document.createElement("div")
  root.appendChild(content)
  box.appendChild(root)
  setFrame({ box, root })

  // The screen is the box: what the app sizes by the viewport follows it.
  const fit = () => {
    const h = `${box.clientHeight}px`
    for (const v of ["--screen-vh", "--screen-svh", "--screen-dvh"]) box.style.setProperty(v, h)
    box.style.setProperty("--screen-vw", `${box.clientWidth}px`)
  }
  fit()
  const size = new ResizeObserver(fit)
  size.observe(box)

  const releaseWheel = holdWheelUntilClicked(box, root)

  setBackend(fakeServer)
  const app = createRoot(content)
  app.render(
    <StrictMode>
      <App initialPath={path} initialUser={user} />
    </StrictMode>,
  )

  return () => {
    app.unmount()
    releaseWheel()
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

  setActive(false)
  box.addEventListener("wheel", onWheel, { passive: false, capture: true })
  box.addEventListener("focusin", onFocusIn)
  document.addEventListener("pointerdown", onPointerDown, true)
  document.addEventListener("click", onClick, true)
  return () => {
    clearTimeout(hideHint)
    box.removeEventListener("wheel", onWheel, { capture: true })
    box.removeEventListener("focusin", onFocusIn)
    document.removeEventListener("pointerdown", onPointerDown, true)
    document.removeEventListener("click", onClick, true)
    hint.remove()
    delete box.dataset.active
  }
}
