import { useCallback, useRef } from "react"
import { reflowing } from "./scrollHold"

/** The root's rem in pixels (Tailwind's sizes are in rem). */
const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16

interface Watched {
  el: HTMLElement
  steps: Readonly<Record<string, number>>
}

/** Every element `useWidthSteps` watches. */
const watched = new Set<Watched>()
/** While the page slides to a new width: the width each element of it will have, which its steps follow. */
const arriving = new Map<HTMLElement, number>()
let arrivingUntil = 0
let arrivingTimer: number | undefined

function apply({ el, steps }: Watched) {
  const width = (performance.now() < arrivingUntil ? arriving.get(el) : undefined) ?? el.clientWidth
  for (const [name, at] of Object.entries(steps)) el.toggleAttribute(`data-${name}`, width / rem() >= at)
}

/**
 * The page is about to slide `delta` pixels wider (narrower if negative) over
 * `ms`: the sidebar or the details panel opening or closing. Its layouts take
 * the steps of the width it will end at now, at once, rather than when the
 * slide crosses one: a Page switching to one column halfway through, its rows
 * drawn where they no longer are for a frame and the page jumping after them.
 * Called before the frame the slide starts in, the reflow is that frame's,
 * which what holds a row in place (`holdInPlace`) sees. What is in the details
 * panel is no wider for it: the panel keeps its width as it slides.
 */
export function pageWidthChanging(delta: number, ms: number) {
  // What is at the top of the view stays there through the reflow, as through a resize.
  reflowing(ms)
  arriving.clear()
  for (const w of watched) if (!w.el.closest('[data-slot="details-panel"]')) arriving.set(w.el, w.el.clientWidth + delta)
  arrivingUntil = performance.now() + ms
  watched.forEach(apply)
  window.clearTimeout(arrivingTimer)
  // Then by what it is again (the same, unless the window changed meanwhile).
  arrivingTimer = window.setTimeout(() => {
    arriving.clear()
    arrivingUntil = 0
    watched.forEach(apply)
  }, ms + 50)
}

/** How long a slide lasts, as `--slide-duration` says where `el` is. */
export function slideMs(el: Element): number {
  const v = getComputedStyle(el).getPropertyValue("--slide-duration").trim()
  return v.endsWith("ms") ? parseFloat(v) : v.endsWith("s") ? parseFloat(v) * 1000 : 0
}

/**
 * Marks the element `ref` is on with `data-<step>` while it is at least that
 * many rem wide, for its classes to read (`data-wide:grid-cols-12`, or
 * `[[data-wide]>&]:…` on its children): a container query by the element's
 * own width, without making it a container.
 *
 * A container (`@container`) above a large subtree makes WebKit restyle all of
 * it each time its size changes: as the sidebar or the details panel slid, a
 * Page's every table cell, each frame, and the desktop app's page moved at half
 * the frame rate. Here only crossing a step changes anything, and a slide
 * crosses none (`pageWidthChanging`). Use it for a layout around many things;
 * `@container` stays fine around a few (a card's header, the top bar).
 */
export function useWidthSteps<T extends HTMLElement>(steps: Readonly<Record<string, number>>) {
  // A callback ref: whichever element it is put on, as it changes, is the one watched.
  const current = useRef<{ w: Watched; observer: ResizeObserver }>(undefined)
  return useCallback(
    (el: T | null) => {
      if (current.current) {
        current.current.observer.disconnect()
        watched.delete(current.current.w)
        current.current = undefined
      }
      if (!el) return
      const w = { el, steps }
      watched.add(w)
      apply(w)
      const observer = new ResizeObserver(() => apply(w))
      observer.observe(el)
      current.current = { w, observer }
    },
    [steps],
  )
}
