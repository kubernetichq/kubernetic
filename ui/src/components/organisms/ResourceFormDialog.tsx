import { Maximize2, Minimize2, X } from "lucide-react"
import { useState } from "react"
import { useFormEditValues } from "@/api/idpHooks"
import type { ResourceForm } from "@/api/idp"
import type { ClusterObject, K8sObject, ObjectRef } from "@/api/types"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { ErrorState } from "@/components/molecules/ErrorState"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { ResourceFormRunner } from "./ResourceFormRunner"

/**
 * A ResourceForm in a large dialog over the page, so creating or editing an
 * object doesn't leave the page listing it; it can cover the whole window,
 * and Escape closes it. Closes once the objects are applied.
 * Editing takes an object the form created (see `useFormOf`), and `editRef`
 * (its type) to read back the objects created with it.
 */
export function ResourceFormDialog({
  form,
  edit,
  editRef,
  initialValues,
  open,
  onOpenChange,
  onDone,
}: {
  form: ResourceForm
  edit?: ClusterObject
  editRef?: ObjectRef
  initialValues?: Record<string, unknown>
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone?: (objects: K8sObject[], cluster: string) => void
}) {
  const editValues = useFormEditValues(form, open ? edit : undefined, editRef)
  const loading = !!edit && editValues.isPending
  const [fullScreen, setFullScreen] = useState(false)
  const change = (o: boolean) => {
    // Each opening starts at the dialog's own size.
    if (!o) setFullScreen(false)
    onOpenChange(o)
  }
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          "flex flex-col gap-0 p-0 sm:max-w-none",
          fullScreen ? "top-0 left-0 h-dvh w-screen max-w-none translate-x-0 translate-y-0 rounded-none ring-0" : "h-[85dvh] max-w-[calc(100%-2rem)] sm:w-[min(72rem,calc(100%-4rem))]",
        )}
      >
        <DialogHeader className="flex-row items-start gap-3 border-b p-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <DialogTitle className="flex items-center gap-2">
              <DynamicIcon name={form.spec.icon} className="size-4" />
              {edit ? `Edit ${edit.metadata.name}` : `New ${form.spec.title}`}
            </DialogTitle>
            <DialogDescription>{edit ? <>{edit.kind} in <span className="font-mono">{edit.$cluster}</span>{edit.metadata.namespace && <> / <span className="font-mono">{edit.metadata.namespace}</span></>}, through the “{form.spec.title}” form.</> : form.spec.description}</DialogDescription>
          </div>
          <div className="-mt-1 -mr-1 flex shrink-0 items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={fullScreen ? "Exit full screen" : "Full screen"} onClick={() => setFullScreen((f) => !f)}>
                  {fullScreen ? <Minimize2 /> : <Maximize2 />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{fullScreen ? "Exit full screen" : "Full screen"}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <DialogClose asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="Close">
                    <X />
                  </Button>
                </DialogClose>
              </TooltipTrigger>
              <TooltipContent shortcut="Esc">Close</TooltipContent>
            </Tooltip>
          </div>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {/* Mounted only while open: reopening starts from the object as it is now, not an old draft. */}
          {open && loading && (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-8" />
              <Skeleton className="h-8" />
              <Skeleton className="h-8" />
            </div>
          )}
          {open && edit && editValues.isError && <ErrorState error={editValues.error} />}
          {open && !loading && !(edit && editValues.isError) && (
            <ResourceFormRunner
              form={form}
              edit={edit}
              initialValues={edit ? editValues.data?.values : initialValues}
              live={editValues.data?.live}
              onCreated={(objs, cluster) => {
                change(false)
                onDone?.(objs, cluster)
              }}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
