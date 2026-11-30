import { ArrowDown, Maximize2, Minimize2 } from "lucide-react"
import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { DOCK_HEIGHT_VAR } from "@/lib/layout"
import { cn } from "@/lib/utils"
import { pageContent, pageTop, screenHeight, themeRoot } from "@/lib/frame"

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

const Row = memo(function Row({ text, source, sourceTone }: { text: string; source?: string; sourceTone?: string }) {
  return (
    <div className={cn("whitespace-pre-wrap break-all", tone(text))}>
      {source && <span className={cn("mr-2 select-none", sourceTone)}>{source}</span>}
      {text || " "}
    </div>
  )
})

/**
 * The scrolling output. It follows: it opens at the newest line and keeps to
 * it as lines arrive, until the user scrolls up to read; scrolling back to
 * the end, or "Jump to latest", follows again.
 */
function Output({ lines, loading, emptyText, follow, onFollow }: { lines: LogLine[] | undefined; loading?: boolean; emptyText: string; follow: boolean; onFollow: (follow: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const tones = sourceTones(lines ?? [])
  useLayoutEffect(() => {
    const el = ref.current
    if (follow && el) el.scrollTop = el.scrollHeight
  }, [lines, follow, loading])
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
        ) : (
          lines.map((l, i) =>
            typeof l === "string" ? <Row key={i} text={l} /> : <Row key={i} text={l.text} source={l.source} sourceTone={tones.get(l.source)} />,
          )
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

/**
 * Terminal-style log output, always dark like a terminal, under its
 * `toolbar`. `fill` sizes it to the rest of the viewport; full screen gives it
 * the whole window (Esc leaves). A new `source` (another pod or container)
 * follows from its newest line again.
 */
export function LogViewer({
  lines,
  loading,
  emptyText = "No logs yet.",
  toolbar,
  title = "Logs",
  source,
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
  fill?: boolean
  className?: string
}) {
  const [pane, setPane] = useState<HTMLDivElement | null>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [follow, setFollow] = useState(true)
  useEffect(() => setFollow(true), [source])
  const height = useViewportFill(pane, !!fill)

  const header = (
    <div className="flex flex-wrap items-end gap-3">
      {toolbar}
      <div className="ml-auto flex items-center gap-2 pb-0.5">
        <span className="text-xs text-muted-foreground">{follow ? "Following — live" : "Paused — scrolled up"}</span>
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
  const output = <Output lines={lines} loading={loading} emptyText={emptyText} follow={follow} onFollow={setFollow} />

  return (
    <>
      <div ref={setPane} className={cn("flex flex-col gap-3", !fill && "h-[480px]", className)} style={height ? { height } : undefined}>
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
