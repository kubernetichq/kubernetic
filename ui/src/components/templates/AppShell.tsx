import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { SidebarInset, SidebarProvider, useSidebar } from "@/components/ui/sidebar"
import { AppSidebar } from "@/components/organisms/AppSidebar"
import { CommandPalette } from "@/components/organisms/CommandPalette"
import { ObjectSearch } from "@/components/organisms/ObjectSearch"
import { PortForwardsMenu } from "@/components/organisms/PortForwardsMenu"
import { ScopePicker } from "@/components/organisms/ScopePicker"
import { AboutDialog } from "@/components/organisms/AboutDialog"
import { SHORTCUTS_KEY, ShortcutsDialog } from "@/components/organisms/ShortcutsDialog"
import { TerminalDock } from "@/components/organisms/TerminalDock"
import { TimeRangePicker } from "@/components/organisms/TimeRangePicker"
import { WhatsNewDialog } from "@/components/organisms/WhatsNewDialog"
import { SidebarToggle } from "@/components/molecules/SidebarToggle"
import { selectedRow } from "@/components/molecules/tableFocus"
import { drawsWindowBar, onAboutRequest } from "@/lib/desktopWindow"
import { pageInBox, themeRoot } from "@/lib/frame"
import { pageWidthChanging, slideMs } from "@/lib/widthSteps"
import { keepTopSteady } from "@/lib/scrollHold"
import { setSidebarOpen, useSidebarHere, useSidebarOpen } from "@/lib/sidebarOpen"
import { useKeyShortcut } from "@/lib/useKeyShortcut"
import { isMainWindow } from "@/lib/tabs"
import { whatsNewClosed, whatsNewOnStart } from "@/lib/whatsNew"
import { APP_VERSION } from "@/api/idp"
import { cn } from "@/lib/utils"

/**
 * The top bar's sidebar button, left of the title: a phone's way to the sidebar, and elsewhere there while the
 * sidebar is hidden, which puts it out of the screen. The desktop app's window bar has one always, before back and
 * forward (`WindowBar`): none here then.
 */
function SidebarSlideSteps() {
  const { open, width, isMobile } = useSidebar()
  const first = useRef(true)
  // The sidebar starting to slide: the page's layouts take the width it will end at, now (`pageWidthChanging`).
  // Out, the page gives up the sidebar's width and the 0.5rem gap it keeps at its left while the sidebar is hidden.
  useLayoutEffect(() => {
    if (first.current) return void (first.current = false)
    const gap = themeRoot().querySelector('[data-slot="sidebar-gap"]')
    const ms = gap && !isMobile ? slideMs(gap) : 0
    if (!ms) return
    const inset = parseFloat(getComputedStyle(document.documentElement).fontSize) / 2
    pageWidthChanging(open ? inset - width : width - inset, ms)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  return null
}

function TopBarSidebarToggle() {
  const { open, openMobile, isMobile, toggleSidebar } = useSidebar()
  return <SidebarToggle open={isMobile ? openMobile : open} onToggle={toggleSidebar} className={cn("-ml-1", (open || drawsWindowBar()) && "md:hidden")} />
}

/**
 * A bottom corner of the card (`rounded-xl`, as `--r`), drawn over what scrolls
 * past it: nothing inside the curve around `center`, the border along it, the
 * background outside. The border is see-through in dark mode, and the card's
 * straight one runs on under the curve: so the curve is the card's colour
 * first and the border over that, as the straight one is, not a second coat.
 */
const corner = (center: string) => {
  const arc = (line: string, outside: string) =>
    `radial-gradient(circle at ${center}, transparent calc(var(--r) - 1.5px), ${line} calc(var(--r) - 1px), ${line} calc(var(--r) - 0.5px), ${outside} var(--r))`
  return `${arc("var(--border)", "transparent")}, ${arc("var(--sidebar)", "var(--background)")}`
}

/**
 * The frame every screen renders in: data-driven sidebar, the screen's title
 * and actions, the cluster and namespace scope, the port forwards (run
 * locally, while any runs), ⌘K palette, ⌘/ object search, ? shortcuts, About, What's new (once by itself on the first start on a
 * newer version), scrolling content, terminal panel.
 */
export function AppShell({ children }: { children: ReactNode }) {
  // One search at a time, ⌘K's or ⌘/'s. What is typed goes along from one to the other; opened anew, either is empty.
  const [search, setSearch] = useState<"go" | "objects" | null>(null)
  const [query, setQuery] = useState("")
  const showSearch = useCallback(
    (next: "go" | "objects" | null) => {
      if (!search) setQuery("")
      setSearch(next)
    },
    [search],
  )
  const showGo = useCallback((open: boolean) => showSearch(open ? "go" : null), [showSearch])
  const showObjects = useCallback((open: boolean) => showSearch(open ? "objects" : null), [showSearch])
  const [shortcuts, setShortcuts] = useState(false)
  useKeyShortcut(SHORTCUTS_KEY, () => setShortcuts(true))
  // "updates": opened to check for a newer version at once.
  const [about, setAbout] = useState<boolean | "updates">(false)
  useEffect(() => onAboutRequest(() => setAbout(true), () => setAbout("updates")), [])
  // Since the version this browser last ran, on the first start on a newer one; else the version running.
  const [whatsNew, setWhatsNew] = useState<{ open: boolean; since?: string }>({ open: false })
  useEffect(() => {
    // The app's other windows, for tabs torn off, leave it to the first.
    const since = isMainWindow() ? whatsNewOnStart(APP_VERSION) : undefined
    if (since) setWhatsNew({ open: true, since })
  }, [])
  // Kept while it closes, so its notes don't change as it fades.
  const showWhatsNew = (open: boolean) => {
    if (!open) whatsNewClosed(APP_VERSION)
    setWhatsNew((w) => (open ? { open } : { ...w, open }))
  }
  // Out or hidden, as the window bar's button, [ and the rail set it.
  const sidebarOpen = useSidebarOpen()
  useSidebarHere()
  // The page scrolls in a box of its own (the desktop app), not the window: set before the app renders.
  const inBox = pageInBox()
  const bar = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  // The sidebar hidden or shown, the window or the details panel resized: the row the
  // panel shows stays where it is, else what is at the top of the view, under the bar.
  useEffect(() => {
    if (content.current) return keepTopSteady(content.current, () => bar.current?.getBoundingClientRect().bottom ?? 0, selectedRow)
  }, [])
  return (
    // Behind the card, and in the sidebar beside it (`AppSidebar`), is the one background. The card is
    // `--sidebar`, a step off it in light mode and in dark: white on white, only its border would tell it apart.
    <SidebarProvider open={sidebarOpen} onOpenChange={setSidebarOpen} className="bg-background">
      <AppSidebar onSearch={() => showGo(true)} onShortcuts={() => setShortcuts(true)} onAbout={() => setAbout(true)} onWhatsNew={() => showWhatsNew(true)} />
      <SidebarSlideSteps />
      {/* The page and the details panel side by side, and the terminals under both. */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Never a container (`@container`): WebKit would restyle the whole page each frame it is resized. */}
        <div data-slot="page-row" className="flex min-w-0 flex-1">
          {/*
            The card every screen renders in: the top bar and the page under it, rounded, with the
            background around it, as tall as the screen: the page scrolls in it, under the bar
            (`scrollInBox`). Where the window scrolls instead (Storybook), the card is as tall as the
            page and what frames it stays on screen: the bar's top corners here, the bottom ones
            below. A phone has no room for a frame and gets none.
            Beside the details panel's column the page keeps this much, and the panel gives way.
          */}
          {/* With the sidebar hidden the card keeps the gap at its left it keeps at its right. */}
          <SidebarInset
            className={cn(
              "min-w-0 bg-transparent transition-[padding] duration-(--slide-duration) ease-(--slide-ease) md:pr-2 lg:min-w-[360px]",
              !sidebarOpen && "md:pl-2",
            )}
          >
            {/* The card. */}
            <div data-slot="page-card" className="flex min-w-0 flex-1 flex-col">
              <div ref={bar} className="sticky top-(--page-top) z-20 md:bg-background md:pt-(--card-gap-top,0.5rem)">
                <div className="@container/topbar relative flex h-11 items-center gap-2 bg-sidebar px-3 md:rounded-t-xl md:border md:border-b-0">
                  <TopBarSidebarToggle />
                  {/* `PageHeader` renders the screen's title here and its actions there. Short of room, the
                      actions keep only their icons (`index.css`), then the title and the pickers are cut short. */}
                  <div data-slot="top-bar-title" className="flex min-w-0 flex-auto items-center gap-2" />
                  <div data-slot="top-bar-actions" className="flex shrink-0 items-center gap-2 empty:hidden" />
                  {/* The pickers sit together, the time range as near the namespace as the namespace is to the cluster. */}
                  <div className="flex min-w-0 items-center">
                    <ScopePicker />
                    <TimeRangePicker />
                  </div>
                  <PortForwardsMenu />
                  {/* The bar is the card's own: only a line that fades out at both ends sets it apart from the page. */}
                  <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-linear-to-r from-transparent via-border to-transparent" />
                </div>
              </div>
              {/* The page scrolls in here, never the document (`scrollInBox`): under the bar and inside the card's
                  sides, so its scrollbar is the card's own; the details panel beside it and the terminals under it
                  apart. Where the window scrolls (Storybook) this only holds the page. */}
              <div
                data-page-scroller
                tabIndex={inBox ? -1 : undefined}
                className={cn("flex min-w-0 flex-1 flex-col", inBox && "bg-sidebar md:border-x")}
              >
                {/* As tall as the screen leaves it at least (`roomBelow` reads what it has spare). */}
                <div ref={content} data-page-content className={cn("min-w-0 flex-1 bg-sidebar p-4 md:p-6", !inBox && "md:border-x")}>
                  {children}
                </div>
              </div>
              {/* The card's bottom edge, at the bottom of the screen above the terminals (`--terminal-dock-height`,
                  where the window scrolls; under the page's box otherwise): the background
                  under it, and its two corners cut out of what scrolls past. */}
              <div
                aria-hidden
                className="pointer-events-none sticky bottom-(--terminal-dock-height,0px) z-30 hidden h-2 bg-background [--r:calc(var(--radius)*1.4)] md:block"
              >
                <div className="absolute bottom-full left-0 size-(--r)" style={{ background: corner("100% 0") }} />
                <div className="absolute inset-x-(--r) bottom-full h-px bg-sidebar">
                  <div className="size-full bg-border" />
                </div>
                <div className="absolute right-0 bottom-full size-(--r)" style={{ background: corner("0 0") }} />
              </div>
            </div>
          </SidebarInset>
          {/*
            The details panel's column (`ResourceDetailSheet` renders in it): as wide as the panel asks
            while it is open, less when the page beside it is at its least, nothing otherwise. It stays
            on screen as the page scrolls. Only opening, closing and the keys slide it: a window resized
            changes no width here, so nothing lags behind it. While the panel fills the window
            (`data-fullscreen`, which it sets) the column is over everything else here: the sidebar,
            the top bar and the card's frame. It ends above the terminals (`--terminal-dock-height`),
            which span the page and the panel alike.
          */}
          <aside
            data-slot="details-panel"
            // It reaches over the gap the card leaves beside it: the panel's handle is there, and would be clipped.
            className="sticky top-(--window-bar) h-[calc(var(--screen-svh)-var(--terminal-dock-height,0px))] min-w-0 shrink self-start overflow-hidden data-fullscreen:z-50 lg:-ml-2 lg:pl-2"
            style={{ flexBasis: "var(--details-panel-width, 0px)", transition: "flex-basis var(--details-panel-slide, var(--slide-duration)) var(--slide-ease)" }}
          />
        </div>
        {/* The terminals, under the card and the panel, outside both: at the bottom of the screen. */}
        <div className="sticky bottom-0 z-30">
          <TerminalDock />
        </div>
      </div>
      <CommandPalette open={search === "go"} onOpenChange={showGo} query={query} onQuery={setQuery} onObjects={() => showObjects(true)} />
      <ObjectSearch open={search === "objects"} onOpenChange={showObjects} query={query} onQuery={setQuery} onPages={() => showGo(true)} />
      <ShortcutsDialog open={shortcuts} onOpenChange={setShortcuts} />
      <AboutDialog
        open={!!about}
        checkUpdates={about === "updates"}
        onOpenChange={setAbout}
        onWhatsNew={() => {
          setAbout(false)
          showWhatsNew(true)
        }}
      />
      <WhatsNewDialog open={whatsNew.open} onOpenChange={showWhatsNew} since={whatsNew.since} />
    </SidebarProvider>
  )
}
