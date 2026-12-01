import { onPageScroll, scrollPageBy } from "./frame"

/** A panel's slide (`--slide-duration`, 300ms), and a little more for the page to settle. */
const HOLD_MS = 450
/** How long after its width last changed a page may still be reflowing. */
const SETTLE_MS = 600
/** While `holdInPlace` holds something, it alone scrolls the page. */
let holdingUntil = 0
/** Until when the page is reflowing for a width it is sliding to (`pageWidthChanging`), its width not yet changed. */
let reflowingUntil = 0

/**
 * The page's layouts are about to change for a width it will slide to over
 * `ms` (`pageWidthChanging`): `keepTopSteady` holds the top of the view through
 * it, as it does when the width itself changes. Call it before the change.
 */
export function reflowing(ms: number) {
  reflowingUntil = performance.now() + ms + SETTLE_MS
}

/**
 * Keeps `el` where it is on the screen while the page around it reflows: a
 * Page made narrower stacks its widgets, and what was in view would leave it.
 * Call it before the layout changes (or as its transition starts).
 */
export function holdInPlace(el: HTMLElement | null | undefined) {
  if (!el) return
  const top = el.getBoundingClientRect().top
  const until = performance.now() + HOLD_MS
  holdingUntil = until
  const step = () => {
    if (!el.isConnected) return
    const moved = el.getBoundingClientRect().top - top
    if (Math.abs(moved) >= 1) scrollPageBy(moved)
    if (performance.now() < until) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

/**
 * What is at the top of the view inside `content`, below `from` (the bottom
 * of what sticks over it): the smallest thing found there, since a gap
 * between two cards answers with the grid holding them, which doesn't move.
 */
function topOf(content: HTMLElement, from: number): HTMLElement | undefined {
  const { left, width } = content.getBoundingClientRect()
  let found: HTMLElement | undefined
  let height = Infinity
  for (const dy of [8, 24, 48]) {
    for (const fx of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const el = document.elementFromPoint(left + width * fx, from + dy)
      if (!(el instanceof HTMLElement) || el === content || !content.contains(el)) continue
      const h = el.getBoundingClientRect().height
      if (h < height) [found, height] = [el, h]
    }
  }
  return found
}

/**
 * Keeps the top of the view still while `content` changes width: the sidebar
 * hidden or shown, the window or the details panel resized. A resize is
 * reported once the page has reflowed, so what is at the top (below `from()`)
 * is noted as the page scrolls, and put back where it was. What `prefer()`
 * names is held instead while it is in view: the row the details panel shows
 * matters more than the top of the page. Returns the undo.
 */
export function keepTopSteady(content: HTMLElement, from: () => number, prefer?: () => HTMLElement | null) {
  let anchor: HTMLElement | undefined
  let top = 0
  let width = content.clientWidth
  const inView = (el: HTMLElement | null | undefined) => {
    if (!el || !content.contains(el)) return undefined
    const { left, top, height } = el.getBoundingClientRect()
    if (top < from()) return undefined
    // By its start: a row of a table scrolled sideways is wider than the page, its middle under the panel.
    const at = document.elementFromPoint(Math.max(left, content.getBoundingClientRect().left) + 8, top + height / 2)
    return at && el.contains(at) ? el : undefined
  }
  const mark = () => {
    const el = inView(prefer?.()) ?? topOf(content, from())
    // Under a dialog nothing of the page is found: what was noted still stands.
    if (!el && anchor?.isConnected) return
    anchor = el
    top = el?.getBoundingClientRect().top ?? 0
  }
  // A width's change isn't over when it's reported: charts measure themselves and redraw a moment later.
  let settledAt = 0
  let queued = 0
  const offScroll = onPageScroll(() => {
    queued ||= requestAnimationFrame(() => {
      queued = 0
      // Until then the scrolling is this putting things back, not the reader moving on.
      if (performance.now() >= Math.max(settledAt, reflowingUntil)) mark()
    })
  })
  const observer = new ResizeObserver(() => {
    const now = performance.now()
    const was = width
    width = content.clientWidth
    if (width !== was) settledAt = now + SETTLE_MS
    // Grown or shrunk at a settled width (rows arriving), or held by a row: only note where things are now.
    if (now >= Math.max(settledAt, reflowingUntil) || now < holdingUntil || !anchor?.isConnected) return mark()
    const moved = anchor.getBoundingClientRect().top - top
    if (Math.abs(moved) >= 1) scrollPageBy(moved)
  })
  observer.observe(content)
  mark()
  return () => {
    offScroll()
    observer.disconnect()
    cancelAnimationFrame(queued)
  }
}
