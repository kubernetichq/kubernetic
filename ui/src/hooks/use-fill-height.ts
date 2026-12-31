import { useLayoutEffect, useRef, useState } from "react"
import { pageContent, pageTop, roomBelow, screenHeight } from "@/lib/frame"

/**
 * The height from where the element starts down to the bottom of the window
 * (less what is below it, and never under `min`), kept as the window resizes
 * and what is around it changes (a notice appearing or going): for a box that
 * scrolls inside itself, to use the screen without making the page scroll.
 * Measured by the room the page has left (`roomBelow`), the same however tall
 * the box is now, so nothing shown for a moment leaves it shorter. `gap` is
 * what is below it (padding, borders, the card's frame) where it isn't on the
 * page but beside it (the details panel).
 */
export function useFillHeight<T extends HTMLElement>({ gap = 24, min = 320 }: { gap?: number; min?: number } = {}) {
  const ref = useRef<T>(null)
  const [height, setHeight] = useState<number>()
  useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current
      if (!el) return
      const room = el.closest("[data-page-content]") ? el.offsetHeight + roomBelow(el) : screenHeight() - pageTop(el) - gap
      setHeight(Math.max(min, Math.floor(room)))
    }
    measure()
    window.addEventListener("resize", measure)
    // Anything around it changes the size of a box it is in: watch those, up to the page.
    const moved = new ResizeObserver(measure)
    for (let el = ref.current?.parentElement; el && el !== pageContent(); el = el.parentElement) moved.observe(el)
    return () => {
      window.removeEventListener("resize", measure)
      moved.disconnect()
    }
  }, [gap, min])
  return [ref, height] as const
}
