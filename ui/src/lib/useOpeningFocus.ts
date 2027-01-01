import { useEffect, useRef, type RefObject } from "react"
import { focusShown } from "./focusShown"

/** How long what opens is left to fill itself in (a sole cluster is picked by itself) before the focus lands. */
const SETTLES_MS = 50

/**
 * Focuses, once, the element of id `id` inside `root` as what holds it opens:
 * when it can take the focus, as a picker can't while what it lists loads.
 * `id` may change meanwhile, and the first key or click ends it: the focus is
 * never taken from whoever started on something else.
 */
export function useOpeningFocus(root: RefObject<HTMLElement | null>, id: string | undefined) {
  const done = useRef(false)
  useEffect(() => {
    const el = root.current
    if (!el || !id || done.current) return
    let timer: number | undefined
    const place = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const target = el.querySelector<HTMLElement>(`#${CSS.escape(id)}:not(:disabled)`)
        if (!target || done.current) return
        done.current = true
        focusShown(target)
      }, SETTLES_MS)
    }
    const stop = () => {
      done.current = true
    }
    place()
    const changes = new MutationObserver(place)
    changes.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] })
    document.addEventListener("keydown", stop, true)
    document.addEventListener("pointerdown", stop, true)
    return () => {
      window.clearTimeout(timer)
      changes.disconnect()
      document.removeEventListener("keydown", stop, true)
      document.removeEventListener("pointerdown", stop, true)
    }
  }, [root, id])
}
