import { Check, ChevronDown } from "lucide-react"
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { MOD, modKey } from "@/lib/platform"
import { cn } from "@/lib/utils"

export interface PickerOption {
  value: string
  label: ReactNode
  /** Text typed to find it; defaults to the value. */
  keywords?: string[]
  /** Picked only by itself, never one of several (all of them). */
  single?: boolean
  /** Stands for every option ("All namespaces"): listed only while nothing is typed, so a search finds only real ones. */
  all?: boolean
}

/** With fewer to pick from than this, all are in view: none are listed apart as recent. */
const ENOUGH_FOR_RECENT = 8

/** A row's box, ticked while it is one of those picked. */
function CheckBox({ checked }: { checked: boolean }) {
  return (
    <span
      data-slot="picker-check"
      aria-hidden
      className={cn("flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border border-input", checked && "border-primary bg-primary text-primary-foreground")}
    >
      {checked && <Check className="size-2.5!" />}
    </span>
  )
}

/** A row's label, on one line: cut short with an ellipsis where the list is too narrow, and only then shown whole on hover. */
function RowLabel({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const onOpenChange = (next: boolean) => {
    const el = ref.current
    setOpen(next && !!el && el.scrollWidth > el.clientWidth)
  }
  return (
    <Tooltip open={open} onOpenChange={onOpenChange}>
      <TooltipTrigger asChild>
        <span ref={ref} className="min-w-0 truncate">
          {children}
        </span>
      </TooltipTrigger>
      {/* Over the label, the whole name starting where the cut one does; only as wide as the window has room for. */}
      <TooltipContent side="top" align="start" className="max-w-(--radix-tooltip-content-available-width) break-all">
        {children}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * A compact button naming what is picked, opening a searchable list: for
 * choices a whole screen is looked at through, like the top bar's cluster.
 * `readOnly` is a choice that can't be made here (the screen on show doesn't
 * use it, or fixes it). `custom` lets what is typed be picked though it isn't
 * listed (a namespace the user may not list namespaces to find).
 *
 * The list is as wide as its longest row, up to 40rem and the room the window
 * has; a row longer than that is cut short, its tooltip showing all of it.
 *
 * `recent` ones come first, under their own heading, in place of their row
 * further down; what is typed searches all of them as one list.
 *
 * With `onToggle`, several can be picked: a click (or Enter) picks one alone
 * and closes the list; its box, a ⌘-click, ⌘Enter or Space adds it to those
 * picked (`selected`) or takes it off, and the list stays open. Where only one
 * can be, Space picks the row the arrows are on and the list stays open. Space
 * is typed into the search instead while a search is being typed.
 */
export function PickerMenu({
  label,
  icon,
  value,
  display,
  options,
  recent,
  onChange,
  selected,
  onToggle,
  open,
  onOpenChange,
  tooltip,
  shortcut,
  readOnly,
  loading,
  placeholder,
  custom,
  note,
  className,
}: {
  /** What is being picked, e.g. "Cluster"; names the button and the search field. */
  label: string
  icon?: ReactNode
  value: string
  /** What the button shows for `value`. */
  display: ReactNode
  options: PickerOption[]
  /** Values picked lately, newest first, listed first where there are many options; ones with no option are left out. Keep them as they are while the list is open. */
  recent?: string[]
  onChange: (value: string) => void
  /** Those picked, where several can be. */
  selected?: string[]
  /** Adds one to those picked, or takes it off. */
  onToggle?: (value: string) => void
  open: boolean
  onOpenChange: (open: boolean) => void
  tooltip: string
  shortcut?: string
  /** Only says what is picked: grayed out, and the list doesn't open. */
  readOnly?: boolean
  loading?: boolean
  placeholder?: string
  /** The option for what is typed when no option's value is it, or null where it can't be picked. */
  custom?: (typed: string) => PickerOption | null
  /** Said above the list, e.g. why it may be short. */
  note?: ReactNode
  className?: string
}) {
  // The tooltip stays away while the list is open, so it doesn't cover it.
  const [tip, setTip] = useState(false)
  const [search, setSearch] = useState("")
  // Whether the pick under way adds to those picked: its box, or ⌘ held as it was clicked or Enter pressed.
  const adding = useRef(false)
  // The row the arrows are on (cmdk's value), and whether a search is being typed, when Space types a space rather than picks.
  const [active, setActive] = useState("")
  const typing = useRef(false)
  open = open && !readOnly
  // The widest the list has been since it opened: what is typed hides rows, and the list keeps its width rather than narrow under the cursor.
  const content = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    if (!open) {
      // Each opening starts afresh: cmdk highlights the first row.
      typing.current = false
      setActive("")
      return setWidth(0)
    }
    const w = content.current?.getBoundingClientRect().width ?? 0
    if (w > width) setWidth(w)
  })
  // However it opens (a click or its key), what was typed the last time is gone; not as it closes, when it would show.
  useLayoutEffect(() => {
    if (open) setSearch("")
  }, [open])
  const typed = search.trim()
  const extra = custom && typed && !options.some((o) => o.value === typed) ? custom(typed) : null
  const select = (o: PickerOption) => {
    const add = adding.current && !!onToggle && !o.single
    adding.current = false
    if (add) {
      onToggle(o.value)
      if (o === extra) setSearch("")
      return
    }
    onChange(o.value)
    onOpenChange(false)
  }
  const pointerDown = (e: PointerEvent) => {
    adding.current = e.metaKey || e.ctrlKey || !!(e.target as Element).closest("[data-slot=picker-check]")
  }
  const keyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") adding.current = e.metaKey || e.ctrlKey
    if (["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"].includes(e.key)) typing.current = false
    // Known by the key as well as by what it types: macOS turns a second Space in quick succession into ". ",
    // and WebKit (the desktop app's) may then report it as typed by its input method, not as a space.
    if ((e.key === " " || e.code === "Space") && !typing.current && !e.nativeEvent.isComposing) {
      const o = rows.get(active)
      if (!o) return
      e.preventDefault()
      // Picked and the list kept open: one of several added or taken off, else the one picked.
      if (onToggle && !o.single) onToggle(o.value)
      else onChange(o.value)
      if (o === extra) setSearch("")
    }
  }
  // cmdk's value for a row, what typing matches. Never empty: cmdk then highlights nothing, and the arrows go nowhere.
  // A row with no value nor keywords ("All namespaces" given neither) goes by its label, or else by a character no one types.
  const itemValue = (o: PickerOption) => [o.value, ...(o.keywords ?? [])].join(" ").trim() || (typeof o.label === "string" ? o.label : "") || "\u200b"
  const rows = new Map<string, PickerOption>(options.map((o) => [itemValue(o), o]))
  if (extra) rows.set(`custom:${extra.value}`, extra)
  const short = options.filter((o) => !o.all).length < ENOUGH_FOR_RECENT
  const recentOptions = typed || short ? [] : (recent ?? []).flatMap((v) => options.find((o) => o.value === v && !o.all) ?? [])
  const isPicked = (o: PickerOption) => (selected?.length ? selected.includes(o.value) : o.value === value)
  const row = (o: PickerOption, itemValue: string, forceMount?: boolean) => (
    <CommandItem
      key={itemValue}
      forceMount={forceMount}
      value={itemValue}
      // Where several can be picked, the boxes say which.
      data-checked={!onToggle || o.single ? isPicked(o) : undefined}
      onPointerDown={pointerDown}
      onSelect={() => select(o)}
    >
      {onToggle && !o.single && <CheckBox checked={isPicked(o)} />}
      <RowLabel>{o.label}</RowLabel>
    </CommandItem>
  )
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        typing.current = false
        onOpenChange(o && !readOnly)
      }}
    >
      <Tooltip open={tip && !open} onOpenChange={setTip}>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`${label}: ${typeof display === "string" ? display : value || "all"}`}
              aria-readonly={readOnly || undefined}
              // Inert, it takes no focus: out of the Tab order, a click doesn't focus it, and no ring if focus lands there anyway
              // (handed back as a list closes). Still hovered, so its tooltip says why.
              tabIndex={readOnly ? -1 : undefined}
              onMouseDown={readOnly ? (e) => e.preventDefault() : undefined}
              className={cn(
                // The pickers sit with no gap, so a focus ring reaches over a neighbor: it stays above that one's hover, whichever side.
                "h-7 max-w-56 gap-1.5 px-2 text-xs font-normal focus-visible:relative focus-visible:z-10",
                // The ghost button's hover is `hover:not-disabled:`, which outranks a plain `hover:`: undo it with the same variants.
                readOnly &&
                  "cursor-default text-muted-foreground opacity-60 hover:not-disabled:bg-transparent hover:not-disabled:text-muted-foreground focus-visible:border-transparent focus-visible:ring-0 dark:hover:not-disabled:bg-transparent",
                className,
              )}
            >
              {icon}
              <span className="truncate">{display}</span>
              {/* Kept while inert (grayed with the rest): the picker keeps its width, so nothing beside it moves. */}
              <ChevronDown className="size-3 opacity-60" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" shortcut={readOnly ? undefined : shortcut}>
          {tooltip}
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        ref={content}
        align="start"
        collisionPadding={8}
        className="w-max max-w-[min(40rem,var(--radix-popover-content-available-width))] min-w-64 p-0"
        style={width ? { minWidth: `min(${width}px, var(--radix-popover-content-available-width, 100vw))` } : undefined}
      >
        <Command value={active} onValueChange={setActive} onKeyDown={keyDown}>
          <CommandInput
            placeholder={placeholder ?? `Find ${label.toLowerCase()}…`}
            aria-label={label}
            value={search}
            onValueChange={(v) => {
              // Spaces and periods typed while picking rows aren't a search: the ". " macOS puts for a double Space, should
              // it get through. No namespace or cluster name holds either.
              if (!typing.current && v.replace(/[\s.]+$/, "") === search.replace(/[\s.]+$/, "")) return
              typing.current = v !== ""
              setSearch(v)
            }}
          />
          {/* The note and the footer take the list's width; their text never widens it. */}
          {note && <p className="border-b px-3 py-2 text-xs text-muted-foreground [contain:inline-size]">{note}</p>}
          <CommandList>
            {/* cmdk doesn't count what is typed as a match. */}
            {!extra && <CommandEmpty>{loading ? "Loading…" : "No match."}</CommandEmpty>}
            {/* cmdk sorts the rows by how well they match what is typed, and leaves them so once it is wiped out:
                they are mounted afresh then, back in their own order ("All namespaces" first). */}
            {recentOptions.length > 0 && (
              <>
                <CommandGroup key="everything">{options.filter((o) => o.all).map((o) => row(o, itemValue(o)))}</CommandGroup>
                <CommandGroup key="recent" heading="Recent">
                  {recentOptions.map((o) => row(o, itemValue(o)))}
                </CommandGroup>
                <CommandSeparator />
              </>
            )}
            <CommandGroup key={search ? "matching" : "all"}>
              {options.filter((o) => (recentOptions.length ? !o.all && !recentOptions.includes(o) : !typed || !o.all)).map((o) => row(o, itemValue(o)))}
            </CommandGroup>
            {extra && (
              // Shown whatever the filter makes of it: it is what was typed.
              <CommandGroup forceMount>{row(extra, `custom:${extra.value}`, true)}</CommandGroup>
            )}
          </CommandList>
          {onToggle && (
            <p className="border-t px-3 py-1.5 text-[11px] text-muted-foreground [contain:inline-size]">
              Space, {MOD}-click or {modKey("↵")} to pick several
            </p>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  )
}
