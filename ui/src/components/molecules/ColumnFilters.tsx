import { ListFilter, RotateCcw, X } from "lucide-react"
import { useState } from "react"
import { TruncatedText } from "@/components/atoms/TruncatedText"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { useQuietRefocus } from "@/hooks/use-quiet-refocus"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

export interface ColumnFilterOption {
  /** `""` stands for rows without a value. */
  value: string
  /** Rows that have it. */
  count?: number
  /** What it reads as in the menu, when not its value. */
  label?: string
  /** Options with a group are listed under it: the menu lists the groups, each opening its own. */
  group?: string
}

/** One of a table's columns as a filter: its values, and those picked. So are its rows' labels and annotations, grouped by key. */
export interface ColumnFilterSpec {
  id: string
  label: string
  options: ColumnFilterOption[]
  selected: string[]
  /** Rows that have each group (a label's key), shown beside it. */
  groupCounts?: Record<string, number>
  /** What a picked value reads as in its chip, when not the value. */
  format?: (value: string) => string
}

/** Values listed at once: past it, the box narrows them down. */
const LISTED = 100

/** A filter set elsewhere on the page (a stat or a chart that was clicked) that narrows this table too. */
export interface PageFilter {
  id: string
  label: string
}

const text = (value: string) => value || "None"

// A toolbar menu (this one, and the columns menu): its options scroll, over a foot that stays put ("Reset to default").
export const MENU = "flex max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))] flex-col overflow-hidden p-0"
/** As wide as its longest name, not its button: one longer than the most it grows to is cut short, its arrow or tick still showing. */
export const MENU_WIDTH = "w-auto max-w-sm min-w-48"
export const MENU_OPTIONS = "min-h-0 overflow-y-auto overscroll-contain p-1"
export const MENU_FOOT = "shrink-0 border-t p-1"

/**
 * A table's filters: a menu of the columns that can be filtered, each
 * opening its values to tick. Any number can be picked, and a row passes with
 * any one of them. Filters set elsewhere on the page (`page`) are listed
 * under them, to untick. The button carries a dot while the filters differ
 * from what the table starts with (as the columns menu's does), so not for a
 * filter it starts on; the menus stay open between picks. "Reset to default" undoes every change to
 * the columns' and puts the page's back where they started (off, unless
 * `onResetPage` says otherwise): it stays in view under the filters, which
 * scroll.
 */
export function ColumnFilterMenu({
  filters,
  changed,
  onChange,
  onReset,
  page = [],
  onClearPage,
  pageChanged,
  onResetPage,
}: {
  filters: ColumnFilterSpec[]
  /** The picks differ from what the table starts with. */
  changed: boolean
  onChange: (id: string, selected: string[]) => void
  onReset: () => void
  page?: PageFilter[]
  onClearPage?: (id: string) => void
  /** The page's filters differ from where it started (a stat's table starts on the stat's). Unset: any of them is a change. */
  pageChanged?: boolean
  /** Puts the page's filters back where they started. Unset: takes them off. */
  onResetPage?: () => void
}) {
  // Unless the page says where it started, its filters are none of the table's defaults.
  const differs = changed || (pageChanged ?? page.length > 0)
  const quiet = useQuietRefocus()
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild onFocus={quiet.onFocus}>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" className="relative" aria-label={differs ? "Filters (changed)" : "Filters"}>
              <ListFilter />
              {differs && <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary ring-2 ring-background" />}
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Filters</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className={cn(MENU, MENU_WIDTH)} onCloseAutoFocus={quiet.onCloseAutoFocus}>
        <div className={MENU_OPTIONS}>
        {filters.length > 0 && <DropdownMenuLabel>Filter by</DropdownMenuLabel>}
        {filters.map((f) => (
          <DropdownMenuSub key={f.id}>
            <DropdownMenuSubTrigger>
              <span title={f.label} className="min-w-0 flex-1 truncate">{f.label}</span>
              {f.selected.length > 0 && <DropdownMenuShortcut className="ml-0 tracking-normal tabular-nums">{f.selected.length}</DropdownMenuShortcut>}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className={SUB_CONTENT}>
              <FilterValues filter={f} onChange={(selected) => onChange(f.id, selected)} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ))}
        {page.length > 0 && (
          <>
            {filters.length > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel>From this page</DropdownMenuLabel>
            {page.map((f) => (
              <DropdownMenuCheckboxItem key={f.id} checked onCheckedChange={() => onClearPage?.(f.id)} onSelect={(e) => e.preventDefault()}>
                <span className="min-w-0 flex-1 truncate">{f.label}</span>
              </DropdownMenuCheckboxItem>
            ))}
          </>
        )}
        </div>
        <div className={MENU_FOOT}>
        <DropdownMenuItem disabled={!differs} onSelect={(e) => {
          e.preventDefault()
          onReset()
          if (onResetPage) onResetPage()
          else page.forEach((f) => onClearPage?.(f.id))
        }}>
          <RotateCcw />
          Reset to default
        </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The submenu `FilterValues` fills: its box stays put over the values, which scroll. */
export const SUB_CONTENT = "flex max-h-80 w-auto max-w-xs min-w-40 flex-col overflow-hidden p-0"

const optionText = (o: ColumnFilterOption) => o.label ?? text(o.value)

/**
 * A column's values to tick, under a box to find one in. Only so many are
 * listed at once. Options in groups (a label's key) are listed by group
 * instead, each opening its own to tick, with how many of them are picked.
 * The columns menu lists the labels and annotations to add with it too.
 */
export function FilterValues({ filter, onChange }: { filter: ColumnFilterSpec; onChange: (selected: string[]) => void }) {
  const [find, setFind] = useState("")
  const q = find.trim().toLowerCase()
  const groups = new Map<string, ColumnFilterOption[]>()
  for (const o of filter.options) {
    if (o.group === undefined) continue
    const g = groups.get(o.group)
    if (g) g.push({ ...o, group: undefined })
    else groups.set(o.group, [{ ...o, group: undefined }])
  }
  const groupNames = [...groups.keys()].filter((g) => !q || g.toLowerCase().includes(q))
  const matches = groups.size ? [] : q ? filter.options.filter((o) => optionText(o).toLowerCase().includes(q)) : filter.options
  const listed = matches.slice(0, LISTED)
  const total = groups.size ? groupNames.length : matches.length
  const shown = groups.size ? Math.min(groupNames.length, LISTED) : listed.length
  return (
    <>
      {/* Above the values, not among them: they scroll under nothing. */}
      <div className="shrink-0 border-b p-1">
        <Input
          // Typing finds a value as soon as the list opens.
          autoFocus
          value={find}
          onChange={(e) => setFind(e.target.value)}
          // The menu would take the keys for its own typeahead; the arrows still move through the values.
          onKeyDown={(e) => !["Escape", "ArrowDown", "ArrowUp"].includes(e.key) && e.stopPropagation()}
          placeholder={`Find ${filter.label.toLowerCase()}…`}
          aria-label={`Find ${filter.label}`}
          className="h-7 text-xs md:text-xs"
        />
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain p-1">
      {groupNames.slice(0, LISTED).map((g) => {
        const options = groups.get(g)!
        const picked = options.filter((o) => filter.selected.includes(o.value)).length
        return (
          <DropdownMenuSub key={g}>
            <DropdownMenuSubTrigger>
              <span title={g} className="min-w-0 flex-1 truncate">{g}</span>
              {/* Beside the name, apart from the rows that have it. */}
              {picked > 0 && <span aria-label={`${picked} picked`} className="rounded-full bg-primary/10 px-1.5 text-xs font-medium text-primary tabular-nums">{picked}</span>}
              {filter.groupCounts?.[g] !== undefined && <span className="pl-1 text-xs text-muted-foreground tabular-nums">{filter.groupCounts[g]}</span>}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className={SUB_CONTENT}>
              <FilterValues filter={{ ...filter, label: g, options }} onChange={onChange} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )
      })}
      {listed.map((o) => (
        <DropdownMenuCheckboxItem
          key={o.value}
          checked={filter.selected.includes(o.value)}
          onCheckedChange={(on) => onChange(on ? [...filter.selected, o.value] : filter.selected.filter((v) => v !== o.value))}
          onSelect={(e) => e.preventDefault()}
        >
          <span title={optionText(o)} className={cn("min-w-0 flex-1 truncate", !o.value && "text-muted-foreground italic")}>{optionText(o)}</span>
          {o.count !== undefined && <span className="pl-3 text-xs text-muted-foreground tabular-nums">{o.count}</span>}
        </DropdownMenuCheckboxItem>
      ))}
      {!shown && <p className="px-2 py-3 text-center text-xs text-muted-foreground">No match.</p>}
      {total > shown && <p className="px-2 py-1.5 text-xs text-muted-foreground">{total - shown} more: type to find one.</p>}
      </div>
    </>
  )
}

const CHIP = "flex h-7 shrink-0 items-center gap-1 rounded-full border border-primary/30 bg-primary/5 pr-1 text-xs leading-none whitespace-nowrap"

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className="flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-primary/20 hover:text-foreground">
      <X className="size-3" />
    </button>
  )
}

/**
 * The values picked in a table's column filters, beside its search box: a
 * chip for each column that has any, naming it once and then its values,
 * each with an × that takes it off. A value cut short says all of it on
 * hover.
 */
export function ColumnFilterChips({ filters, onChange }: { filters: ColumnFilterSpec[]; onChange: (id: string, selected: string[]) => void }) {
  return (
    <>
      {filters
        .filter((f) => f.selected.length)
        .map((f) => (
          <span key={f.id} role="group" aria-label={`${f.label} filter`} className={cn(CHIP, "pl-2.5")}>
            <span className="text-muted-foreground">{f.label}:</span>
            {f.selected.map((v) => {
              const shown = f.format?.(v) ?? text(v)
              return (
                <span key={v} className="flex h-5 items-center gap-0.5 rounded-full bg-primary/10 pr-0.5 pl-2">
                  <TruncatedText text={shown} className={cn("max-w-40 font-medium", !v && "italic")} />
                  <RemoveButton label={`Remove filter ${f.label}: ${shown}`} onClick={() => onChange(f.id, f.selected.filter((s) => s !== v))} />
                </span>
              )
            })}
          </span>
        ))}
    </>
  )
}

/** The filters set elsewhere on the page that narrow a widget, as chips like a column's: each with an × that takes it off. */
export function PageFilterChips({ filters, onClear }: { filters: PageFilter[]; onClear: (id: string) => void }) {
  return (
    <>
      {filters.map((f) => (
        <span key={f.id} className={cn(CHIP, "pl-1")}>
          <span className="flex h-5 items-center gap-0.5 rounded-full bg-primary/10 pr-0.5 pl-2">
            <TruncatedText text={f.label} className="max-w-48 font-medium" />
            <RemoveButton label={`Remove filter ${f.label}`} onClick={() => onClear(f.id)} />
          </span>
        </span>
      ))}
    </>
  )
}
