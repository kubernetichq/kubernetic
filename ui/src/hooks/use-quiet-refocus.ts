import { useRef, type FocusEvent } from "react"

/**
 * For a button that is both a menu's trigger and a tooltip's: closing the
 * menu hands the focus back to the button, which would open its tooltip with
 * no pointer near it. `onCloseAutoFocus` goes on the menu's content and
 * `onFocus` on the tooltip's trigger: the focus the menu returns stays quiet,
 * any other still shows the tooltip.
 */
export function useQuietRefocus() {
  const returning = useRef(false)
  return {
    onCloseAutoFocus: () => {
      returning.current = true
      // The menu focuses its trigger right after this, if at all (not when it closed by a click elsewhere).
      setTimeout(() => (returning.current = false))
    },
    onFocus: (e: FocusEvent) => {
      if (!returning.current) return
      returning.current = false
      e.preventDefault()
    },
  }
}
