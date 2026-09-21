import { useFormEditValues } from "@/api/idpHooks"
import type { ResourceForm } from "@/api/idp"
import type { ClusterObject, K8sObject, ObjectRef } from "@/api/types"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { ErrorState } from "@/components/molecules/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { ResourceFormRunner } from "./ResourceFormRunner"

/**
 * A ResourceForm in a side sheet, so creating or editing an object doesn't
 * leave the page listing it. Closes once the objects are applied.
 * Editing takes an object the form created (see `useFormOf`), and `editRef`
 * (its type) to read back the objects created with it.
 */
export function ResourceFormSheet({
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
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 sm:max-w-xl">
        <SheetHeader className="border-b">
          <SheetTitle className="flex items-center gap-2">
            <DynamicIcon name={form.spec.icon} className="size-4" />
            {edit ? `Edit ${edit.metadata.name}` : `New ${form.spec.title}`}
          </SheetTitle>
          <SheetDescription>{edit ? <>{edit.kind} in <span className="font-mono">{edit.$cluster}</span>{edit.metadata.namespace && <> / <span className="font-mono">{edit.metadata.namespace}</span></>}, through the “{form.spec.title}” form.</> : form.spec.description}</SheetDescription>
        </SheetHeader>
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
              layout="compact"
              onCreated={(objs, cluster) => {
                onOpenChange(false)
                onDone?.(objs, cluster)
              }}
            />
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
