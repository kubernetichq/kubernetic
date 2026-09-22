import { useMemo } from "react"
import { useResourceList } from "@/api/hooks"
import { useClusters } from "@/api/idpHooks"
import type { FilterWidget as FilterWidgetSpec } from "@/api/idp"
import { ClusterBadge } from "@/components/atoms/ClusterBadge"
import { SelectField, type SelectOption } from "@/components/molecules/SelectField"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useBound, usePageState } from "./pageState"

/** An input whose value other widgets bind to as `{{ widgets.<id>.value }}`. */
export function FilterWidget({ widget }: { widget: FilterWidgetSpec }) {
  const { widgets, setWidget } = usePageState()
  const value = widgets[widget.id]?.value as string | undefined
  const set = (v: string) => setWidget(widget.id, { value: v })
  const { clusters, isPending: clustersLoading } = useClusters()
  const { value: nsCluster, missing } = useBound(widget.cluster ?? "*")
  const namespaces = useResourceList(widget.control === "namespace" && !missing.length ? { cluster: String(nsCluster || "*"), group: "", version: "v1", resource: "namespaces" } : null, { watch: false })

  const options = useMemo<SelectOption[]>(() => {
    switch (widget.control) {
      case "cluster":
        return [
          ...(widget.allowAll ? [{ value: "*", label: "All clusters" }] : []),
          ...clusters.map((c) => ({ value: c.metadata.name, label: <ClusterBadge name={c.metadata.name} environment={c.spec.environment} /> })),
        ]
      case "namespace": {
        const names = [...new Set((namespaces.data?.items ?? []).map((n) => n.metadata.name))].sort()
        return [...(widget.allowAll ? [{ value: "", label: "All namespaces" }] : []), ...names.map((n) => ({ value: n, label: n }))]
      }
      default:
        return [...(widget.allowAll ? [{ value: "", label: "All" }] : []), ...(widget.options ?? []).map((o) => ({ value: o, label: o }))]
    }
  }, [widget, clusters, namespaces.data])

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
      options={options}
      onChange={set}
      disabled={(widget.control === "cluster" && clustersLoading) || (widget.control === "namespace" && namespaces.isPending)}
      placeholder={widget.control === "namespace" && namespaces.isPending ? "Loading…" : "Select…"}
    />
  )
}
