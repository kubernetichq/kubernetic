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
      {/* Beside the details panel's column the page keeps this much, and the panel gives way. */}
      <SidebarInset className="min-w-0 bg-muted/30 lg:min-w-[360px]">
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
      {/*
        The details panel's column (`ResourceDetailSheet` renders in it): as wide as the panel asks
        while it is open, less when the page beside it is at its least, nothing otherwise. It stays
        on screen as the page scrolls. Only opening, closing and the keys slide it: a window resized
        changes no width here, so nothing lags behind it.
      */}
      <aside
        data-slot="details-panel"
        className="sticky top-0 h-(--screen-svh) min-w-0 shrink self-start overflow-hidden"
        style={{ flexBasis: "var(--details-panel-width, 0px)", transition: "flex-basis var(--details-panel-slide, 200ms) ease-in-out" }}
      />
      <CommandPalette open={search} onOpenChange={setSearch} />
    </SidebarProvider>
  )
}
