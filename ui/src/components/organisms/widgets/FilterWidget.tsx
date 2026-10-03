import type { FilterWidget as FilterWidgetSpec } from "@/api/idp"
import { SelectField } from "@/components/molecules/SelectField"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { remember, usePageState } from "./pageState"

/**
 * An input whose value other widgets bind to as `{{ widgets.<id>.value }}`.
 * Cluster and namespace come from the top bar, as `{{ scope.* }}`.
 */
export function FilterWidget({ widget }: { widget: FilterWidgetSpec }) {
  const { widgets, setWidget } = usePageState()
  const value = widgets[widget.id]?.value as string | undefined
  const set = (v: string) => {
    setWidget(widget.id, { value: v })
    if (widget.remember) remember(widget.id, v)
  }

  const id = `filter-${widget.id}`
  if (widget.control === "text") {
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id} className="text-xs text-muted-foreground">{widget.label}</Label>
        <Input id={id} value={value ?? ""} onChange={(e) => set(e.target.value)} className="h-8 text-[13px]" />
      </div>
    )
  }
  return (
    <SelectField
      id={id}
      label={widget.label}
      value={value}
      options={[...(widget.allowAll ? [{ value: "", label: "All" }] : []), ...(widget.options ?? []).map((o) => ({ value: o, label: o }))]}
      onChange={set}
    />
  )
}
