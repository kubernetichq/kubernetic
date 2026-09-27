import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "./index.css"
import { setBackend } from "./api/client"
import { fakeServer } from "./api/fake/server"
import { App } from "./app/App"
import { BOX_CLASS, ROOT_CLASS, setFrame } from "./lib/frame"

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
 * the focus is in it. Returns what unmounts it. One demo per page.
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

  setBackend(fakeServer)
  const app = createRoot(content)
  app.render(
    <StrictMode>
      <App initialPath={path} initialUser={user} />
    </StrictMode>,
  )

  return () => {
    app.unmount()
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
