import { Plus, X } from "lucide-react"
import { useClusters, useFleetDiscovery } from "@/api/idpHooks"
import { typesCluster, type Query, type Where, type WhereOp } from "@/api/idp"
import { useScope } from "@/app/scope"
import { SelectField, type SelectOption } from "@/components/molecules/SelectField"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { typeKey } from "@/lib/k8s"
import { renderString } from "@/lib/template"
import { Field, TextField } from "./fields"

const OPS: WhereOp[] = ["eq", "neq", "in", "notin", "exists", "missing"]

export function WhereEditor({ where, onChange, label = "Where" }: { where: Where[] | undefined; onChange: (w: Where[]) => void; label?: string }) {
  const rows = where ?? []
  const set = (i: number, patch: Partial<Where>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  return (
    <Field label={label} hint={rows.length ? "The checkbox marks a condition optional: skipped while its value is empty." : "No conditions: every object counts."}>
      <div className="flex flex-col gap-1.5">
        {rows.map((w, i) => (
          <div key={i} className="grid grid-cols-[1fr_4.5rem_1fr_auto_auto] items-center gap-1">
            <Input value={w.path} onChange={(e) => set(i, { path: e.target.value })} placeholder="$status" className="h-7 font-mono text-[11px]" aria-label="Path" />
            <select value={w.op} onChange={(e) => set(i, { op: e.target.value as WhereOp })} className="h-7 rounded-md border bg-transparent px-1 text-[11px]" aria-label="Operator">
              {OPS.map((o) => <option key={o}>{o}</option>)}
            </select>
            <Input
              value={Array.isArray(w.value) ? w.value.join(",") : (w.value ?? "")}
              onChange={(e) => set(i, { value: w.op === "in" || w.op === "notin" ? e.target.value.split(",").map((s) => s.trim()) : e.target.value })}
              disabled={w.op === "exists" || w.op === "missing"}
              placeholder="Running"
              className="h-7 font-mono text-[11px]"
              aria-label="Value"
            />
            <label className="flex items-center" title="Optional: skip this condition while its value is empty (e.g. no chart selection)">
              <Checkbox checked={!!w.optional} onCheckedChange={(c) => set(i, { optional: c === true || undefined })} aria-label="Optional" />
            </label>
            <Button variant="ghost" size="icon-xs" aria-label="Remove condition" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
              <X />
            </Button>
          </div>
        ))}
        <Button variant="outline" size="xs" className="self-start" onClick={() => onChange([...rows, { path: "$status", op: "eq", value: "" }])}>
          <Plus /> Condition
        </Button>
      </div>
    </Field>
  )
}

/**
 * Edits a widget's query: where the data comes from. Fields accept {{ bindings }}.
 * `fixedType`: the widget knows what it lists (e.g. capacity, pods); only which objects is edited.
 */
export function QueryEditor({ query, onChange, fixedType }: { query: Query; onChange: (q: Query) => void; fixedType?: boolean }) {
  const { clusters } = useClusters()
  // The types of the clusters the query reads: the top bar's for a binding to it, every match's for a pattern.
  const { scope } = useScope()
  const discovery = useFleetDiscovery(String(renderString(query.cluster, { scope }) ?? "") || typesCluster(query.group), query.group)
  const set = (patch: Partial<Query>) => onChange({ ...query, ...patch })

  const clusterOptions = [
    { value: "{{scope.cluster}}", label: "↳ Cluster in the top bar" },
    { value: "*", label: "All clusters (*)" },
    { value: "prod-*", label: "Production (prod-*)" },
    ...clusters.map((c) => ({ value: c.metadata.name, label: c.metadata.name })),
  ]
  if (!clusterOptions.some((o) => o.value === query.cluster)) clusterOptions.push({ value: query.cluster, label: query.cluster })

  const typeValue = `${query.group}/${query.version}/${query.resource}`
  const typeOptions: SelectOption[] = (discovery.data ?? []).map((t) => ({ value: `${t.group}/${t.version}/${t.resource}`, keywords: [t.kind], label: <span className="flex gap-2"><span>{t.kind}</span><span className="font-mono text-[10px] text-muted-foreground">{typeKey(t)}</span></span> }))
  if (!typeOptions.some((o) => o.value === typeValue)) typeOptions.unshift({ value: typeValue, label: query.resource === "*" ? <span>Every type of <span className="font-mono text-xs">{query.group}</span></span> : <span className="font-mono text-xs">{typeKey(query)}</span> })

  return (
    <div className="flex flex-col gap-3">
      <SelectField label="Cluster" value={query.cluster} options={clusterOptions} onChange={(v) => set({ cluster: v })} />
      {!fixedType && (
        <SelectField
          label="Resource type"
          value={typeValue}
          options={typeOptions}
          onChange={(v) => {
            const [group, version, resource] = v.split("/")
            set({ group, version, resource })
          }}
        />
      )}
      <TextField label="Namespace" value={query.namespace} onChange={(v) => set({ namespace: v || undefined })} placeholder="all namespaces" mono hint="Accepts bindings, e.g. the top bar's {{scope.namespace ?? ''}}" />
      <TextField label="Label selector" value={query.labelSelector} onChange={(v) => set({ labelSelector: v || undefined })} placeholder="app=payments-api" mono />
      <WhereEditor label="Filter (where)" where={query.where} onChange={(where) => set({ where: where.length ? where : undefined })} />
    </div>
  )
}
