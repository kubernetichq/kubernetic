import { useLayoutEffect, useRef, useState } from "react"
import { pageContent, pageHeight, pageTop, screenHeight } from "@/lib/frame"

/**
 * The height from where the element starts down to the bottom of the window
 * (less what is below it, and never under `min`), kept as the window resizes
 * and what is above it moves (a notice appearing, a loading line going): for a
 * box that scrolls inside itself, to use the screen without making the page scroll.
 * `gap` is a first guess at what is below (padding, borders, the card's frame):
 * while the page still scrolls, the space actually below it is measured instead.
 */
export function useFillHeight<T extends HTMLElement>({ gap = 24, min = 320 }: { gap?: number; min?: number } = {}) {
  const ref = useRef<T>(null)
  const [height, setHeight] = useState<number>()
  useLayoutEffect(() => {
    let below = gap
    const measure = () => {
      const el = ref.current
      if (!el) return
      // Where it starts on the page, not on screen: as the page scrolled to its top.
      const top = pageTop(el)
      // Only while it scrolls is the page no taller than its content, so what is under the box is
      // what lies below it; otherwise the page may be stretched to the screen, and the guess stays.
      if (pageHeight() > screenHeight()) below = Math.max(0, Math.ceil(pageHeight() - top - el.offsetHeight))
      setHeight(Math.max(min, Math.floor(screenHeight() - top - below)))
    }
    // A new size may pad the page differently: start again from the guess.
    const resized = () => {
      below = gap
      measure()
    }
    measure()
    window.addEventListener("resize", resized)
    // Anything above it changes the size of a box it is in: watch those, up to the page.
    const moved = new ResizeObserver(measure)
    for (let el = ref.current?.parentElement; el && el !== pageContent(); el = el.parentElement) moved.observe(el)
    return () => {
      window.removeEventListener("resize", resized)
      moved.disconnect()
    }
  }, [gap, min])
  return [ref, height] as const
}
