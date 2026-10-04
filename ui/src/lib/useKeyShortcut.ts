import { useEffect, useRef, type RefObject } from "react"
import { onWindowKey } from "@/lib/frame"

/** A key typed into a field or an editor belongs to it. */
const editing = (el: Element | null) => !!el?.closest("input,textarea,select,[contenteditable='true'],.cm-editor")
/** A dialog or menu owns the keyboard while it is open. */
const layered = (el: Element | null) => !!el?.closest("[role='dialog'],[role='alertdialog'],[role='menu']")

interface Binding {
  key: string
  run: () => void
  /** Where the focus may be, even inside a dialog (the details panel), for the key to work. */
  within?: RefObject<Element | null>
}

// Every bound key on the screen, the latest mounted last: when two claim a key
// (the details panel's Edit over the page's Studio), the latest wins. One
// keydown listener serves them all.
const bindings: Binding[] = []
let unlisten: (() => void) | undefined

/** A letter is typed without Shift (⇧ is its own binding), Caps Lock or not; a symbol (`#`) with whatever it takes. */
const matches = (e: KeyboardEvent, key: string) => (/^[a-z]$/.test(key) ? e.key.toLowerCase() === key && !e.shiftKey : e.key === key)

function onKeyDown(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
  const active = document.activeElement
  if (editing(active)) return
  for (let i = bindings.length - 1; i >= 0; i--) {
    const b = bindings[i]
    if (!matches(e, b.key)) continue
    if (layered(active) && !(active && b.within?.current?.contains(active))) continue
    e.preventDefault()
    b.run()
    return
  }
}

/** Whether a screen on show binds `key` (as the embedded demo waits to press it, once its page is up). */
export const hasBinding = (key: string) => bindings.some((b) => b.key === key)

/** Whether a bound key is what `e` types, so other key handlers (table stepping) leave it be. */
export const isBound = (e: KeyboardEvent) => bindings.some((b) => matches(e, b.key))

function bind(b: Binding) {
  if (!bindings.length) unlisten = onWindowKey(onKeyDown)
  bindings.push(b)
  return () => {
    bindings.splice(bindings.indexOf(b), 1)
    if (!bindings.length) unlisten?.()
  }
}

export interface KeyShortcut {
  /** A lowercase letter, or a symbol such as `#`. */
  key: string
  run: () => void
  enabled?: boolean
}

/**
 * Binds keys (no modifiers; a letter without Shift) on the whole screen while
 * mounted, unless the focus is in a field or an editor, or in a dialog or a
 * menu other than `within`. Of two bindings of a key, the latest mounted wins.
 */
export function useKeyShortcuts(shortcuts: KeyShortcut[], within?: RefObject<Element | null>) {
  const latest = useRef(shortcuts)
  latest.current = shortcuts
  const keys = shortcuts.filter((s) => s.enabled !== false).map((s) => s.key)
  const signature = keys.join("\u0000")
  useEffect(() => {
    if (!signature) return
    const unbind = signature.split("\u0000").map((key) => bind({ key, within, run: () => latest.current.find((s) => s.key === key && s.enabled !== false)?.run() }))
    return () => unbind.forEach((u) => u())
  }, [signature, within])
}

/** A dialog, a menu or anything that pops up (a select, a popover, a tooltip), open anywhere: Esc closes it first. */
const POPUPS = "[role='dialog'],[role='alertdialog'],[role='menu'],[role='listbox'],[data-radix-popper-content-wrapper]"

/**
 * Esc, once nothing nearer has a use for it: not while typing in a field or an
 * editor, nor while anything is open (the details panel included), nor when
 * whatever has the focus took it (a table's row steps out first).
 */
export function useEscape(onEscape: () => void, enabled = true) {
  const latest = useRef(onEscape)
  latest.current = onEscape
  useEffect(() => {
    if (!enabled) return
    return onWindowKey((e) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.repeat || e.isComposing) return
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      if (editing(document.activeElement) || (e.target instanceof Element && editing(e.target))) return
      if (document.querySelector(POPUPS)) return
      e.preventDefault()
      latest.current()
    })
  }, [enabled])
}

/** One key: `useKeyShortcuts` for a single binding. */
export function useKeyShortcut(key: string, onKey: () => void, enabled = true) {
  useKeyShortcuts([{ key, run: onKey, enabled }])
}
