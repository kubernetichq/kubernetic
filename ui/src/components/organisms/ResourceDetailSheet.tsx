import { Maximize2 } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"
import type { ObjectRef } from "@/api/types"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { paths } from "@/lib/routing"
import { ResourceDetail } from "./ResourceDetail"

/** An object's detail page, slid in from the right over the current page. */
export function ResourceDetailSheet({ objRef: current, onClose }: { objRef: ObjectRef | undefined; onClose: () => void }) {
  // Keep showing the last object while the sheet slides out.
  const [last, setLast] = useState(current)
  if (current && (!last || paths.object(current) !== paths.object(last))) setLast(current)
  const objRef = current ?? last
  return (
    <Sheet open={!!current} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full gap-0 data-[side=right]:sm:max-w-3xl">
        {objRef && (
          <>
            <SheetHeader className="flex-row items-center gap-2 border-b py-2.5 pr-12">
              <SheetTitle className="sr-only">{objRef.name}</SheetTitle>
              <SheetDescription className="sr-only">
                {objRef.resource} in {objRef.namespace ? `${objRef.cluster}/${objRef.namespace}` : objRef.cluster}
              </SheetDescription>
              <Button variant="ghost" size="sm" asChild>
                <Link to={paths.object(objRef)}>
                  <Maximize2 /> Open full page
                </Link>
              </Button>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              <ResourceDetail key={paths.object(objRef)} objRef={objRef} onDeleted={onClose} />
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
