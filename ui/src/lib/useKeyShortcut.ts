import { useEffect, useRef } from "react"

/** A key typed into a field or an editor belongs to it. */
const editing = (el: Element | null) => !!el?.closest("input,textarea,select,[contenteditable='true'],.cm-editor")
/** A dialog or menu owns the keyboard while it is open. */
const layered = (el: Element | null) => !!el?.closest("[role='dialog'],[role='alertdialog'],[role='menu']")

/**
 * Binds a bare letter key (no modifiers) on the whole screen while mounted,
 * unless the focus is in a field, an editor, a dialog or a menu. `enabled: false`
 * leaves the key free.
 */
export function useKeyShortcut(key: string, onKey: () => void, enabled = true) {
  const latest = useRef(onKey)
  latest.current = onKey
  useEffect(() => {
    if (!enabled) return
    const handler = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== key || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat) return
      const active = document.activeElement
      if (editing(active) || layered(active)) return
      e.preventDefault()
      latest.current()
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [key, enabled])
}
