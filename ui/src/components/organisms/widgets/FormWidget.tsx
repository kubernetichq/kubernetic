import { useForm } from "@/api/idpHooks"
import type { FormWidget as FormWidgetSpec } from "@/api/idp"
import { ErrorState } from "@/components/molecules/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import { FormRunner } from "../FormRunner"
import { WidgetFrame } from "./WidgetFrame"

/** Embeds a Form in a page. */
export function FormWidget({ widget }: { widget: FormWidgetSpec }) {
  const form = useForm(widget.form)
  return (
    <WidgetFrame title={widget.title ?? form.data?.spec.title} description={widget.description ?? form.data?.spec.description}>
      {form.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      ) : form.isError ? (
        <ErrorState error={form.error} />
      ) : (
        <FormRunner form={form.data} layout="compact" />
      )}
    </WidgetFrame>
  )
}
