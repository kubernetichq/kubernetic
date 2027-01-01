import { ArrowDown, ChevronDown, ChevronUp, ListFilter, Maximize2, Minimize2 } from "lucide-react"
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { DOCK_HEIGHT_VAR } from "@/lib/layout"
import { logSearch, nearestLine, splitMatches } from "@/lib/logSearch"
import { readableLine } from "@/lib/logText"
import { useKeyShortcuts } from "@/lib/useKeyShortcut"
import { cn } from "@/lib/utils"
import { pageContent, pageTop, screenHeight, themeRoot } from "@/lib/frame"
import { SearchInput } from "./SearchInput"
import { SEARCH_KEY, TABLE_ROOT, useSearchKey } from "./tableFocus"

/** A line of output, or one tagged with where it came from (a pod, when several are merged). */
export type LogLine = string | { text: string; source: string }

function tone(line: string): string {
  if (/"level":"error"|panic:|\bERROR\b|\bFATAL\b|exit status/.test(line)) return "text-red-400"
  if (/"level":"warn"|\bWARN/.test(line)) return "text-amber-300"
  return "text-zinc-200"
}

// Red and amber are taken by severity.
const SOURCE_TONES = ["text-sky-400", "text-violet-400", "text-emerald-400", "text-fuchsia-400", "text-cyan-300", "text-lime-300"]

/** A colour per source, by name so it holds across refreshes; up to six never share one. */
function sourceTones(lines: LogLine[]): Map<string, string> {
  const sources = [...new Set(lines.flatMap((l) => (typeof l === "string" ? [] : [l.source])))].sort()
  return new Map(sources.map((s, i) => [s, SOURCE_TONES[i % SOURCE_TONES.length]]))
}

/** Filling the viewport never goes below this, so a short window still shows a useful log. */
const MIN_FILL_HEIGHT = 320
/** The page's own bottom padding and the shell's frame under it, left under a pane that fills the viewport. */
const FILL_GAP = 32
/** How close to the end counts as being at it, for following. */
const AT_END_PX = 8

/**
 * The height from `el`'s top to the bottom of the viewport, less the docked
 * terminal panel: what makes a pane fill the screen without the page
 * scrolling. Kept current as the window, or anything above, changes size.
 */
function useViewportFill(el: HTMLElement | null, enabled: boolean): number | undefined {
  const [height, setHeight] = useState<number>()
  useLayoutEffect(() => {
    if (!enabled || !el) return
    const measure = () => {
      const top = pageTop(el)
      const dock = parseFloat(getComputedStyle(themeRoot()).getPropertyValue(DOCK_HEIGHT_VAR)) || 0
      setHeight(Math.max(MIN_FILL_HEIGHT, Math.floor(screenHeight() - top - dock - FILL_GAP)))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(pageContent())
    window.addEventListener("resize", measure)
    return () => {
      ro.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [el, enabled])
  return enabled ? height : undefined
}

const textOf = (l: LogLine) => (typeof l === "string" ? l : l.text)

/** Each line's text as it is read. A log is held whole and grows by a line, so those it had are kept. */
function useTexts(lines: LogLine[] | undefined): string[] {
  const kept = useRef(new Map<string, string>())
  return useMemo(() => {
    const next = new Map<string, string>()
    const texts = (lines ?? []).map((l) => {
      const raw = textOf(l)
      const text = next.get(raw) ?? kept.current.get(raw) ?? readableLine(raw)
      next.set(raw, text)
      return text
    })
    kept.current = next
    return texts
  }, [lines])
}

const Row = memo(function Row({ index, text, source, sourceTone, search, current }: { index: number; text: string; source?: string; sourceTone?: string; search?: RegExp; current?: boolean }) {
  return (
    <div data-line={index} className={cn("whitespace-pre-wrap break-all", tone(text), current && "bg-zinc-800")}>
      {source && <span className={cn("mr-2 select-none", sourceTone)}>{source}</span>}
      {search
        ? splitMatches(text, search).map((part, i) =>
            i % 2 ? (
              <mark key={i} className={cn("rounded-xs", current ? "bg-amber-400 text-zinc-950" : "bg-amber-400/35 text-inherit")}>
                {part}
              </mark>
            ) : (
              part
            ),
          )
        : text || " "}
    </div>
  )
})

/** What a log is searched for, and where in it the search is. */
interface Search {
  regexp?: RegExp
  /** Lines (their indexes) that match, in order. */
  matches: number[]
  /** The matching line stepped to, by its index. */
  current?: number
  /** Changes when `current` is to be brought into view. */
  step: number
  /** Show the matching lines alone. */
  only: boolean
}

/**
 * The scrolling output. It follows: it opens at the newest line and keeps to
 * it as lines arrive, until the user scrolls up to read; scrolling back to
 * the end, or "Jump to latest", follows again. Stepping to a match out of view
 * pauses it too.
 */
function Output({
  lines,
  texts,
  loading,
  emptyText,
  follow,
  onFollow,
  search,
}: {
  lines: LogLine[] | undefined
  /** What each of `lines` says, as it is read. */
  texts: string[]
  loading?: boolean
  emptyText: string
  follow: boolean
  onFollow: (follow: boolean) => void
  search: Search
}) {
  const ref = useRef<HTMLDivElement>(null)
  const tones = sourceTones(lines ?? [])
  const { regexp, current, step } = search
  const only = search.only && !!regexp
  const shown = only ? search.matches : lines?.map((_, i) => i)
  useLayoutEffect(() => {
    const el = ref.current
    if (follow && el) el.scrollTop = el.scrollHeight
  }, [lines, follow, loading, only, regexp])
  // Mounted anew (full screen), a paused log goes back to the match; a followed one stays at its end.
  const stepped = useRef(follow ? step : -1)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || stepped.current === step) return
    stepped.current = step
    const row = current === undefined ? null : el.querySelector<HTMLElement>(`[data-line="${current}"]`)
    if (!row || (row.offsetTop >= el.scrollTop && row.offsetTop + row.offsetHeight <= el.scrollTop + el.clientHeight)) return
    onFollow(false)
    // Its own scroller only: scrollIntoView would move the page too.
    el.scrollTop = row.offsetTop - (el.clientHeight - row.offsetHeight) / 2
  }, [step, current, onFollow])
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget
          const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight <= AT_END_PX
          if (atEnd !== follow) onFollow(atEnd)
        }}
        className="absolute inset-0 overflow-auto overscroll-contain rounded-lg border bg-zinc-950 p-3 font-mono text-[12px] leading-5"
        role="log"
        aria-live="polite"
      >
        {loading ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-3 bg-zinc-800" style={{ width: `${50 + ((i * 37) % 45)}%` }} />
            ))}
          </div>
        ) : !lines?.length ? (
          <p className="text-zinc-500">{emptyText}</p>
        ) : !shown?.length ? (
          <p className="text-zinc-500">No line matches.</p>
        ) : (
          shown.map((i) => {
            const l = lines[i]
            const source = typeof l === "string" ? undefined : l.source
            return <Row key={i} index={i} text={texts[i]} source={source} sourceTone={source && tones.get(source)} search={regexp} current={i === current} />
          })
        )}
      </div>
      {!follow && !!lines?.length && (
        <Button size="sm" variant="secondary" className="absolute right-5 bottom-3 shadow-md" onClick={() => onFollow(true)}>
          <ArrowDown /> Jump to latest
        </Button>
      )}
    </div>
  )
}

const matchingLines = (texts: string[], search: RegExp | undefined) => (search ? texts.flatMap((t, i) => (t.search(search) < 0 ? [] : [i])) : [])

function SearchButton({ label, shortcut, pressed, disabled, onClick, children }: { label: string; shortcut?: string; pressed?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={onClick} className="aria-pressed:bg-muted aria-pressed:text-foreground">
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent shortcut={shortcut}>{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * Terminal-style log output, always dark like a terminal, under its
 * `toolbar`. `fill` sizes it to the rest of the viewport; full screen gives it
 * the whole window (Esc leaves). A new `source` (another pod or container)
 * follows from its newest line again.
 *
 * Its search marks what it finds in the lines held, starting at the newest
 * that matches: ⇧Enter goes up to older ones, Enter down, around at either end.
 */
export function LogViewer({
  lines,
  loading,
  emptyText = "No logs yet.",
  toolbar,
  title = "Logs",
  source,
  ended,
  fill,
  className,
}: {
  lines: LogLine[] | undefined
  loading?: boolean
  emptyText?: string
  /** Controls shown above the output, kept in full screen. */
  toolbar?: ReactNode
  /** What full screen is titled, e.g. the pod and container. */
  title?: string
  source?: string
  /** What wrote it has ended (a container's previous run): nothing is followed. */
  ended?: boolean
  fill?: boolean
  className?: string
}) {
  const [pane, setPane] = useState<HTMLDivElement | null>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [follow, setFollow] = useState(true)
  useEffect(() => setFollow(true), [source])
  const height = useViewportFill(pane, !!fill)

  const [query, setQuery] = useState("")
  const [only, setOnly] = useState(false)
  const [step, setStep] = useState(0)
  // The line stepped to, by its text as well: indexes shift as old lines are dropped.
  const [at, setAt] = useState<{ index: number; text: string }>()
  useEffect(() => setAt(undefined), [source])
  const texts = useTexts(lines)
  const regexp = useMemo(() => logSearch(query), [query])
  const matches = useMemo(() => matchingLines(texts, regexp), [texts, regexp])
  const current = regexp && at && nearestLine(texts, at.index, at.text)
  const position = current === undefined ? -1 : matches.indexOf(current)
  const goTo = (index: number | undefined) => {
    setAt(index === undefined ? undefined : { index, text: texts[index] })
    setStep((s) => s + 1)
  }
  const onQuery = (q: string) => {
    setQuery(q)
    goTo(matchingLines(texts, logSearch(q)).at(-1))
  }
  /** Up (-1) to an older match or down (1) to a newer one, around at either end. */
  const move = (by: 1 | -1) => {
    if (!matches.length) return
    goTo(position < 0 ? matches.at(-1) : matches[(position + by + matches.length) % matches.length])
  }
  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === "Enter") {
      e.preventDefault()
      move(e.shiftKey ? -1 : 1)
    } else if (e.key === "Escape") {
      // Leaves the box, its query kept, and goes no further.
      e.preventDefault()
      e.stopPropagation()
      e.currentTarget.blur()
    }
  }

  // "/" goes to the box as to a table's; in full screen, a dialog, to that one's alone.
  const rootRef = useRef<HTMLDivElement | null>(null)
  rootRef.current = pane
  const dialogRef = useRef<HTMLDivElement>(null)
  const searchTarget = useSearchKey(!fullscreen, rootRef)
  const focusSearch = () => {
    const box = dialogRef.current?.querySelector<HTMLInputElement>('[data-slot="search-input"] input')
    box?.focus()
    box?.select()
  }
  useKeyShortcuts([{ key: SEARCH_KEY, run: focusSearch, enabled: fullscreen }], dialogRef)

  const header = (
    <div className="flex flex-wrap items-end gap-3">
      {toolbar}
      <div className="flex items-center gap-1">
        <SearchInput
          value={query}
          onChange={onQuery}
          onKeyDown={onSearchKeyDown}
          placeholder="Search the log…"
          shortcut={fullscreen || searchTarget ? SEARCH_KEY : undefined}
          className="w-56"
        />
        {regexp && (
          <>
            <span className="px-1 font-mono text-xs text-muted-foreground tabular-nums" aria-live="polite" title="Lines that match">
              {position < 0 ? matches.length : `${position + 1}/${matches.length}`}
            </span>
            <SearchButton label="Previous match" shortcut="⇧ Enter" disabled={!matches.length} onClick={() => move(-1)}>
              <ChevronUp />
            </SearchButton>
            <SearchButton label="Next match" shortcut="Enter" disabled={!matches.length} onClick={() => move(1)}>
              <ChevronDown />
            </SearchButton>
            <SearchButton
              label="Only matching lines"
              pressed={only}
              onClick={() => {
                setOnly(!only)
                // Back among all the lines, the match is in view with those around it: few enough
                // matches fit the pane, which then counts as being at the end, following.
                if (only || !follow) setStep((s) => s + 1)
              }}
            >
              <ListFilter />
            </SearchButton>
          </>
        )}
      </div>
      <div className="ml-auto flex items-center gap-2 pb-0.5">
        <span className="text-xs text-muted-foreground">{ended ? "Ended" : follow ? "Following live" : "Paused, scrolled up"}</span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={fullscreen ? "Exit full screen" : "Full screen"} onClick={() => setFullscreen(!fullscreen)}>
              {fullscreen ? <Minimize2 /> : <Maximize2 />}
            </Button>
          </TooltipTrigger>
          <TooltipContent shortcut={fullscreen ? "Esc" : undefined}>{fullscreen ? "Exit full screen" : "Full screen"}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
  const output = <Output lines={lines} texts={texts} loading={loading} emptyText={emptyText} follow={follow} onFollow={setFollow} search={{ regexp, matches, current, step, only }} />

  return (
    <>
      <div
        ref={setPane}
        {...{ [TABLE_ROOT]: "" }}
        className={cn("flex flex-col gap-3", !fill && "h-[480px]", className)} style={height ? { height } : undefined}
      >
        {!fullscreen && (
          <>
            {header}
            {output}
          </>
        )}
      </div>
      {/* A dialog of its own, so it covers the window even from inside a sheet, and Esc leaves only it. It
          stands for the page, so it is the page's shade (`bg-sidebar`), not a dialog's, as the log is inline. */}
      <Dialog open={fullscreen} onOpenChange={setFullscreen}>
        <DialogContent
          ref={dialogRef}
          // The log takes the focus, not its search box: Esc leaves full screen at once.
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            dialogRef.current?.focus()
          }}
          // In the search box, Esc leaves only that.
          onEscapeKeyDown={(e) => e.target instanceof HTMLInputElement && e.preventDefault()}
          showCloseButton={false}
          className="top-(--window-bar) left-0 flex h-(--screen-dvh) w-(--screen-vw) max-w-none translate-x-0 translate-y-0 flex-col gap-3 rounded-none bg-sidebar p-4 ring-0 sm:max-w-none"
        >
          <DialogTitle className="text-sm">{title}</DialogTitle>
          <DialogDescription className="sr-only">The log in full screen. Press Escape to leave.</DialogDescription>
          {header}
          {output}
        </DialogContent>
      </Dialog>
    </>
  )
}
