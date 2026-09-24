import { ChevronLeft } from "lucide-react"
import type { ReactNode } from "react"
import { Link } from "react-router"
import { ScopePicker } from "@/components/organisms/ScopePicker"
import { Button } from "@/components/ui/button"
import { paths } from "@/lib/routing"

/** Full-screen builder frame: toolbar on top, palette | canvas | inspector below. */
export function StudioLayout({ toolbar, left, right, notice, children }: { toolbar: ReactNode; left?: ReactNode; right?: ReactNode; notice?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-svh flex-col bg-background">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b px-3">
        <Button variant="ghost" size="icon-sm" asChild aria-label="Back to Studio">
          <Link to={paths.page("studio")}>
            <ChevronLeft />
          </Link>
        </Button>
        <span className="rounded-md bg-primary px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-primary-foreground uppercase">Studio</span>
        <div className="flex min-w-0 flex-1 items-center gap-3">{toolbar}</div>
        {/* What the preview is looked at through, as in the app's top bar. */}
        <ScopePicker />
      </header>
      {notice && <div className="border-b px-3 py-2">{notice}</div>}
      <div className="flex min-h-0 flex-1">
        {left && <aside className="w-64 shrink-0 overflow-y-auto border-r bg-muted/20">{left}</aside>}
        <main className="min-w-0 flex-1 overflow-auto bg-muted/40 [background-image:radial-gradient(var(--border)_1px,transparent_1px)] [background-size:16px_16px]">{children}</main>
        {right && <aside className="w-80 shrink-0 overflow-y-auto border-l bg-background">{right}</aside>}
      </div>
    </div>
  )
}
