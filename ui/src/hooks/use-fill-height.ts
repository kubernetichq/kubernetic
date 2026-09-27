import { useLayoutEffect, useRef, useState } from "react"
import { pageContent, pageTop, screenHeight } from "@/lib/frame"

/**
 * The height from where the element starts down to the bottom of the window
 * (less `gap`, and never under `min`), kept as the window resizes and what is
 * above it moves (a notice appearing, a loading line going): for a box
 * that scrolls inside itself, to use the screen without making the page scroll.
 */
export function useFillHeight<T extends HTMLElement>({ gap = 24, min = 320 }: { gap?: number; min?: number } = {}) {
  const ref = useRef<T>(null)
  const [height, setHeight] = useState<number>()
  useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current
      // Where it starts on the page, not on screen: as the page scrolled to its top.
      if (el) setHeight(Math.max(min, Math.floor(screenHeight() - pageTop(el) - gap)))
    }
    measure()
    window.addEventListener("resize", measure)
    // Anything above it changes the size of a box it is in: watch those, up to the page.
    const moved = new ResizeObserver(measure)
    for (let el = ref.current?.parentElement; el && el !== pageContent(); el = el.parentElement) moved.observe(el)
    return () => {
      window.removeEventListener("resize", measure)
      moved.disconnect()
    }
  }, [gap, min])
  return [ref, height] as const
}
