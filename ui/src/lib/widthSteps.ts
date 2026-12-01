import { useCallback, useRef } from "react"

/** The root's rem in pixels (Tailwind's sizes are in rem). */
const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16

/**
 * Marks the element `ref` is on with `data-<step>` while it is at least that
 * many rem wide, for its classes to read (`data-wide:grid-cols-12`, or
 * `[[data-wide]>&]:…` on its children): a container query by the element's
 * own width, without making it a container.
 *
 * A container (`@container`) above a large subtree makes WebKit restyle all of
 * it each time its size changes: as the sidebar or the details panel slid, a
 * Page's every table cell, each frame, and the desktop app's page moved at half
 * the frame rate. Here only crossing a step changes anything. Use it for a
 * layout around many things; `@container` stays fine around a few (a card's
 * header, the top bar).
 */
export function useWidthSteps<T extends HTMLElement>(steps: Readonly<Record<string, number>>) {
  // A callback ref: whichever element it is put on, as it changes, is the one watched.
  const observer = useRef<ResizeObserver>(undefined)
  return useCallback(
    (el: T | null) => {
      observer.current?.disconnect()
      observer.current = undefined
      if (!el) return
      const check = () => {
        const width = el.clientWidth / rem()
        for (const [name, at] of Object.entries(steps)) el.toggleAttribute(`data-${name}`, width >= at)
      }
      check()
      observer.current = new ResizeObserver(check)
      observer.current.observe(el)
    },
    [steps],
  )
}
