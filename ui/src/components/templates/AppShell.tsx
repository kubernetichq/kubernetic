import { useEffect, useRef, useState, type ReactNode } from "react"
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"
import { AppSidebar } from "@/components/organisms/AppSidebar"
import { CommandPalette } from "@/components/organisms/CommandPalette"
import { ScopePicker } from "@/components/organisms/ScopePicker"
import { TerminalDock } from "@/components/organisms/TerminalDock"
import { TimeRangePicker } from "@/components/organisms/TimeRangePicker"
import { HistoryButtons, TOP_BAR_TOOLTIP } from "@/components/molecules/HistoryButtons"
import { selectedRow } from "@/components/molecules/tableFocus"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { keepTopSteady } from "@/lib/scrollHold"

/**
 * The frame every screen renders in: data-driven sidebar, back/forward, the
 * cluster and namespace scope, ⌘K palette, scrolling content, terminal panel.
 */
export function AppShell({ children, toolbar }: { children: ReactNode; toolbar?: ReactNode }) {
  const [search, setSearch] = useState(false)
  const bar = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  // The sidebar hidden or shown, the window or the details panel resized: the row the
  // panel shows stays where it is, else what is at the top of the view, under the bar.
  useEffect(() => {
    if (content.current) return keepTopSteady(content.current, () => bar.current?.getBoundingClientRect().bottom ?? 0, selectedRow)
  }, [])
  return (
    <SidebarProvider>
      <AppSidebar onSearch={() => setSearch(true)} />
      {/* The details panel (`ResourceDetailSheet`) pushes the page aside: it says how much room it takes. */}
      <SidebarInset
        className="min-w-0 bg-muted/30"
        style={{ paddingRight: "var(--details-panel-width, 0px)", transition: "padding-right var(--details-panel-slide, 200ms) ease-in-out" }}
      >
        <div ref={bar} className="sticky top-0 z-20 flex h-11 items-center gap-2 border-b bg-background/80 px-3 backdrop-blur">
          <Tooltip>
            <TooltipTrigger asChild>
              <SidebarTrigger />
            </TooltipTrigger>
            <TooltipContent {...TOP_BAR_TOOLTIP} shortcut="⌘B">
              Toggle sidebar
            </TooltipContent>
          </Tooltip>
          {/* A phone browser has its own back and forward. */}
          <div className="hidden sm:contents">
            <HistoryButtons />
          </div>
          <ScopePicker />
          <TimeRangePicker />
          <div className="flex min-w-0 flex-1 items-center gap-2">{toolbar}</div>
        </div>
        <div ref={content} className="min-w-0 flex-1 p-4 md:p-6">{children}</div>
        <TerminalDock />
      </SidebarInset>
      <CommandPalette open={search} onOpenChange={setSearch} />
    </SidebarProvider>
  )
}
