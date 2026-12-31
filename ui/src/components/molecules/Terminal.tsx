import { FitAddon } from "@xterm/addon-fit"
import { Terminal as XTerm } from "@xterm/xterm"
import "@xterm/xterm/css/xterm.css"
import { useEffect, useRef } from "react"
import { toast } from "sonner"
import type { ExecSession } from "@/api/types"
import { cn } from "@/lib/utils"
import { themeRoot } from "@/lib/frame"
import { APPLE } from "@/lib/platform"

/** Zinc, like LogViewer. */
const THEME = {
  background: "#09090b",
  foreground: "#e4e4e7",
  cursor: "#e4e4e7",
  selectionBackground: "#3f3f46",
  black: "#18181b",
  brightBlack: "#52525b",
}

/**
 * Copies the selection as terminals on Linux and Windows do: Ctrl+Shift+C, and
 * Ctrl+C while text is selected (with none, it interrupts, as ever). xterm
 * knows neither: it leaves the first to the browser, which opens its
 * inspector, and interrupts on the second. A Mac's ⌘C, and pasting, are the
 * browser's own.
 */
function copyKeys(t: XTerm) {
  // Whether the press being held copied: its repeats must not interrupt once
  // the selection is gone.
  let copied = false
  t.attachCustomKeyEventHandler((e) => {
    // By keyCode, as xterm reads ^C: the same key on a layout that isn't Latin.
    if (e.type !== "keydown" || e.keyCode !== 67 || !e.ctrlKey || e.altKey || e.metaKey) return true
    if (!e.repeat) copied = false
    if (!e.shiftKey && !copied && !t.hasSelection()) return true
    e.preventDefault()
    e.stopPropagation()
    if (e.repeat || !t.hasSelection()) return false
    copied = true
    const failed = () => toast.error("Couldn't copy to the clipboard")
    // No clipboard where the page isn't served securely (plain http).
    if (!navigator.clipboard) failed()
    else void navigator.clipboard.writeText(t.getSelection()).then(undefined, failed)
    // So the next Ctrl+C interrupts.
    if (!e.shiftKey) t.clearSelection()
    return false
  })
}

/**
 * A TTY attached to a session: keystrokes go to it, its output is drawn, and
 * the size follows the element. Always dark, like LogViewer. `readOnly` stops
 * input once the process is gone, keeping what it printed. `focused` takes the
 * keyboard when it turns true, e.g. as its tab is picked, and again whenever
 * `focusKey` changes, e.g. entering full screen from a button.
 */
export function Terminal({
  session,
  readOnly,
  focused = true,
  focusKey,
  className,
}: {
  session: ExecSession
  readOnly?: boolean
  focused?: boolean
  focusKey?: unknown
  className?: string
}) {
  const el = useRef<HTMLDivElement>(null)
  const term = useRef<XTerm>(null)

  useEffect(() => {
    const t = new XTerm({
      theme: THEME,
      fontFamily: getComputedStyle(themeRoot()).getPropertyValue("--font-mono").trim() || "monospace",
      fontSize: 12,
      lineHeight: 1.25,
      cursorBlink: true,
      scrollback: 5000,
    })
    const fit = new FitAddon()
    t.loadAddon(fit)
    t.open(el.current!)
    term.current = t
    if (!APPLE) copyKeys(t)
    const offData = session.onData((d) => t.write(d))
    const input = t.onData((d) => session.write(d))
    const resize = t.onResize(({ cols, rows }) => session.resize(cols, rows))
    // Hidden (a background tab, a collapsed panel), there is no size to fit to:
    // fitting then would squeeze it to a few columns. It fits once shown.
    const refit = () => el.current?.offsetParent && fit.fit()
    // Fit on every size change; rAF keeps it out of the observer's own callback.
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(refit)
    })
    observer.observe(el.current!)
    refit()
    session.resize(t.cols, t.rows)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      offData()
      input.dispose()
      resize.dispose()
      t.dispose()
      term.current = null
    }
  }, [session])

  useEffect(() => {
    const t = term.current
    if (!t) return
    t.options.disableStdin = !!readOnly
    t.options.cursorBlink = !readOnly
    if (readOnly) t.blur()
  }, [readOnly, session])

  useEffect(() => {
    if (focused && !readOnly) term.current?.focus()
  }, [focused, focusKey, readOnly, session])

  return (
    <div className={cn("h-[480px] overflow-hidden rounded-lg border bg-zinc-950 p-2", className)}>
      <div ref={el} className="size-full" role="application" aria-label="Terminal" />
    </div>
  )
}
