import { ChevronDown, ChevronUp, Maximize2 } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"
import type { ObjectRef } from "@/api/types"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { paths } from "@/lib/routing"
import { ResourceDetail } from "./ResourceDetail"

/** Where the shown object sits in the list it was opened from. */
export interface SheetNavigation {
  index: number
  count: number
  onPrev?: () => void
  onNext?: () => void
}

/**
 * An object's detail page, slid in from the right. Non-modal: the page stays
 * visible and clickable, and swapping `objRef` while open replaces the content
 * without animating the panel again.
 */
export function ResourceDetailSheet({ objRef: current, nav, onClose }: { objRef: ObjectRef | undefined; nav?: SheetNavigation; onClose: () => void }) {
  // Keep showing the last object while the sheet slides out.
  const [last, setLast] = useState(current)
  if (current && (!last || paths.object(current) !== paths.object(last))) setLast(current)
  const objRef = current ?? last
  return (
    <Sheet open={!!current} modal={false} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        overlay={false}
        className="w-full gap-0 data-[side=right]:sm:max-w-2xl"
        // Clicks on the page (e.g. another row) must not close the panel, and opening it must not steal focus.
        onInteractOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => e.preventDefault()}
        // It never took the focus, so on the way out it leaves it where it is — on the row.
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        {objRef && (
          <>
            <SheetHeader className="flex-row items-center gap-1 border-b py-2 pr-12">
              <SheetTitle className="sr-only">{objRef.name}</SheetTitle>
              <SheetDescription className="sr-only">
                {objRef.resource} in {objRef.namespace ? `${objRef.cluster}/${objRef.namespace}` : objRef.cluster}
              </SheetDescription>
              {nav && (
                <>
                  <Button variant="ghost" size="icon-sm" aria-label="Previous item" title="Previous item (↑ in the list)" disabled={!nav.onPrev} onClick={nav.onPrev}>
                    <ChevronUp />
                  </Button>
                  <Button variant="ghost" size="icon-sm" aria-label="Next item" title="Next item (↓ in the list)" disabled={!nav.onNext} onClick={nav.onNext}>
                    <ChevronDown />
                  </Button>
                  <span className="px-1 text-xs text-muted-foreground tabular-nums">
                    {nav.index + 1} of {nav.count}
                  </span>
                </>
              )}
              <Button variant="ghost" size="sm" className="ml-auto" asChild>
                <Link to={paths.object(objRef)}>
                  <Maximize2 /> Open full page
                </Link>
              </Button>
            </SheetHeader>
            <div key={paths.object(objRef)} className="min-h-0 flex-1 overflow-y-auto p-5">
              <ResourceDetail objRef={objRef} onDeleted={onClose} />
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
