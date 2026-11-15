import { ChevronLeft } from "lucide-react"
import { useEffect, useRef, type ReactNode } from "react"
import { Link, useBlocker, useNavigate } from "react-router"
import { useNavHistory, useNavTitle } from "@/app/navHistory"
import { ConfirmDialog } from "@/components/molecules/ConfirmDialog"
import { YamlEditor } from "@/components/molecules/YamlEditor"
import { ScopePicker } from "@/components/organisms/ScopePicker"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { paths } from "@/lib/routing"
import { cn } from "@/lib/utils"
import { useEscape } from "@/lib/useKeyShortcut"

/**
 * Full-screen builder frame: toolbar on top, palette | canvas | inspector below.
 * On a phone the toolbar wraps to its own row and the panes stack, canvas first,
 * scrolling as one; with no panes beside it (YAML, Preview) the canvas is what
 * the toolbar leaves, however many rows it wraps to. Esc exits as the back button does: back to the screen the
 * builder was opened from, else the Studio. Leaving with unsaved changes
 * (`dirty`), by either or any other way, asks first.
 */
export function StudioLayout({ toolbar, left, right, notice, dirty = false, children }: { toolbar: ReactNode; left?: ReactNode; right?: ReactNode; notice?: ReactNode; dirty?: boolean; children: ReactNode }) {
  const navigate = useNavigate()
  const history = useNavHistory()
  const exit = () => (history.canGoBack ? history.back() : navigate(paths.page("studio")))
  // Names the history entry, and the desktop app's tab, as the Studio's own Page is named.
  useNavTitle("Studio", "palette")
  useEscape(exit)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname)
  // "Leave" closes the dialog too, and a close resets the blocker: after proceeding, that would block
  // again what proceeding started. Going back (Esc, the back button) arrives only later, so it was blocked anew.
  const leaving = useRef(false)
  useEffect(() => {
    if (blocker.state === "blocked") leaving.current = false
  }, [blocker.state])
  return (
    <div className="flex h-(--screen-svh) flex-col bg-card dark:bg-background">
      {/* A container, so the toolbar fits by its own width (in the embedded demo, the box's, not the window's). */}
      <header className="@container flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-2 md:h-12 md:flex-nowrap md:py-0">
        <Button variant="ghost" size="icon-sm" asChild aria-label="Exit Studio" title="Exit Studio (Esc)">
          <Link to={paths.page("studio")} onClick={(e) => (e.preventDefault(), exit())}>
            <ChevronLeft />
          </Link>
        </Button>
        <span className="rounded-md bg-primary px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-primary-foreground uppercase">Studio</span>
        <div className="order-last flex min-w-0 basis-full flex-wrap items-center gap-x-3 gap-y-2 md:order-none md:flex-1 md:basis-auto md:flex-nowrap">{toolbar}</div>
        {/* What the preview is looked at through, as in the app's top bar. */}
        <div className="ml-auto flex min-w-0 md:ml-0">
          <ScopePicker />
        </div>
      </header>
      {notice && <div className="border-b px-3 py-2">{notice}</div>}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
        {left && <aside className="order-last shrink-0 border-t bg-muted/20 md:order-none md:w-64 md:overflow-y-auto md:border-t-0 md:border-r">{left}</aside>}
        <main className={cn("order-first min-w-0 shrink-0 bg-muted/40 md:order-none md:flex-1 md:shrink md:overflow-auto", !left && !right && "min-h-0 flex-1 shrink overflow-auto", "[background-image:radial-gradient(var(--border)_1px,transparent_1px)] [background-size:16px_16px]")}>{children}</main>
        {right && <aside className="shrink-0 border-t bg-card dark:bg-background md:w-80 md:overflow-y-auto md:border-t-0 md:border-l">{right}</aside>}
      </div>
      <ConfirmDialog
        open={blocker.state === "blocked"}
        onOpenChange={(open) => !open && !leaving.current && blocker.reset?.()}
        title="Leave with unsaved changes?"
        description="What you changed here and haven't saved is lost."
        confirmLabel="Leave"
        destructive
        onConfirm={() => {
          leaving.current = true
          blocker.proceed?.()
        }}
      />
    </div>
  )
}

/**
 * A builder's YAML mode: what doesn't parse above, and the editor as tall as
 * the canvas is, to the bottom of the screen: the layout sizes it, so a
 * toolbar that wraps to more rows as the window narrows leaves it shorter,
 * never scrolling the page.
 */
export function StudioYaml({ value, onChange, error }: { value: string; onChange: (text: string) => void; error?: string }) {
  return (
    <div className="flex h-full flex-col gap-2">
      {error && (
        <Alert variant="destructive" className="shrink-0 py-2">
          <AlertDescription className="font-mono text-xs">{error}</AlertDescription>
        </Alert>
      )}
      <YamlEditor value={value} onChange={onChange} height="100%" className="min-h-0 flex-1" />
    </div>
  )
}
