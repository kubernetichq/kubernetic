import { Fragment, useRef } from "react"
import { Kbd } from "@/components/atoms/Kbd"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { drawsWindowBar } from "@/lib/desktopWindow"
import { APPLE, ctrlKey, modKey } from "@/lib/platform"

/** The key that opens the list of shortcuts. */
export const SHORTCUTS_KEY = "?"

/** A shortcut as the list says it: its keys (each a key cap; several are alternatives) and what it does. */
interface Shortcut {
  keys: string[][]
  label: string
}

interface Group {
  title: string
  shortcuts: Shortcut[]
}

const one = (...keys: string[]) => [keys]
const either = (...keys: string[]) => keys.map((k) => [k])

/**
 * Every key the app binds, by where it works. Keep it in step with the
 * bindings: `useKeyShortcuts`' callers, `DataTable`'s row keys,
 * `navHistory`'s, `tableFocus`'s and `Terminal`'s.
 */
export function shortcutGroups(tabs = drawsWindowBar()): Group[] {
  const groups: Group[] = [
    {
      title: "General",
      shortcuts: [
        { keys: one(modKey("K")), label: "Search" },
        { keys: one(modKey("/")), label: "Search objects by name" },
        { keys: one(SHORTCUTS_KEY), label: "Keyboard shortcuts" },
        { keys: one("["), label: "Show or hide the sidebar" },
        { keys: one("C"), label: "Pick the cluster" },
        { keys: one("N"), label: "Pick the namespace" },
        { keys: one("M"), label: "Pick the time range" },
        { keys: one("S"), label: "Open in Studio" },
        { keys: either(modKey("["), modKey("←")), label: "Back" },
        { keys: either(modKey("]"), modKey("→")), label: "Forward" },
        { keys: one("Esc"), label: "Go up a level" },
      ],
    },
    {
      title: "Tables",
      shortcuts: [
        { keys: one("/"), label: "Search the table, or the cards" },
        { keys: [["T"], ["⇧", "T"]], label: "Next or previous table" },
        { keys: one("V"), label: "Open the table full screen" },
        { keys: one("↑", "↓"), label: "Move between rows" },
        { keys: either("PgUp", "PgDn"), label: "Move a page of rows" },
        { keys: either("Home", "End"), label: "First or last row" },
        { keys: one("Enter"), label: "Open the row" },
        { keys: one("Space"), label: "Show the row in the details panel" },
        { keys: [["A"], ["⇧", "F10"]], label: "The row's actions" },
        { keys: one("Esc"), label: "Leave the row" },
      ],
    },
    {
      title: "Logs",
      shortcuts: [
        { keys: one("/"), label: "Search the log" },
        { keys: one("Enter"), label: "Next match, further down" },
        { keys: one("⇧", "Enter"), label: "Previous match, further up" },
        { keys: one("Esc"), label: "Leave the search box" },
      ],
    },
    {
      title: "Terminal",
      shortcuts: [
        { keys: APPLE ? one(modKey("C")) : either(modKey("⇧C"), modKey("C")), label: "Copy the selected text" },
        { keys: one(modKey(APPLE ? "V" : "⇧V")), label: "Paste" },
      ],
    },
    {
      title: "Objects",
      shortcuts: [
        { keys: one("↑", "↓"), label: "Previous or next item of the list" },
        { keys: one("E"), label: "Edit" },
        { keys: one("#"), label: "Delete" },
        { keys: one("P"), label: "View the page" },
        { keys: one("T"), label: "Open a terminal" },
        { keys: one("F"), label: "Details panel full screen" },
      ],
    },
  ]
  if (tabs)
    groups.push({
      title: "Tabs",
      shortcuts: [
        { keys: one(modKey("T")), label: "New tab" },
        { keys: one(modKey("W")), label: "Close the tab" },
        { keys: one(modKey("⇧T")), label: "Reopen a closed tab" },
        { keys: one(`${modKey("1")}–9`), label: "Go to a tab" },
        { keys: either(ctrlKey("⇥"), modKey("⇧]")), label: "Next tab" },
        { keys: either(ctrlKey("⇧⇥"), modKey("⇧[")), label: "Previous tab" },
      ],
    })
  return groups
}

function Keys({ keys }: { keys: string[][] }) {
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
      {keys.map((combo, i) => (
        <Fragment key={i}>
          {i > 0 && <span>or</span>}
          {combo.map((k) => (
            <Kbd key={k}>{k}</Kbd>
          ))}
        </Fragment>
      ))}
    </span>
  )
}

/** The keyboard's shortcuts, by where they work: opened by ? and from the user menu. */
export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const groups = shortcutGroups()
  const content = useRef<HTMLDivElement>(null)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={content}
        // The dialog itself takes the focus, not its close button (which would show its ring): Esc and the arrows still work.
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          content.current?.focus({ preventScroll: true })
        }}
        className="max-h-[calc(var(--screen-svh)-4rem)] overflow-y-auto sm:max-w-3xl"
      >
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>An object's own actions show their keys in its menu.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {groups.map((g) => (
            <section key={g.title} className="flex flex-col gap-1">
              <h3 className="mb-1 text-xs font-medium text-muted-foreground">{g.title}</h3>
              <dl className="flex flex-col">
                {g.shortcuts.map((s) => (
                  <div key={s.label} className="flex items-center justify-between gap-4 border-b border-border/50 py-1.5 last:border-0">
                    <dt>{s.label}</dt>
                    <dd className="select-none">
                      <Keys keys={s.keys} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
