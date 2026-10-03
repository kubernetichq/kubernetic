import { ArrowDown, ArrowUp, Plus, X } from "lucide-react"
import type { Column, ColumnFormat } from "@/api/idp"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"

const FORMATS: ColumnFormat[] = ["text", "mono", "status", "age", "number", "labels", "cluster", "link", "bytes", "cpu"]

/** Columns are `header` + a `path` (or `{{ template }}`) + a format, and what they show on hovering the header. */
export function ColumnsEditor({ columns, onChange, optional }: { columns: Column[]; onChange: (c: Column[]) => void; /** A table's columns: any but the first can be optional, off until the viewer turns it on. */ optional?: boolean }) {
  const set = (i: number, patch: Partial<Column>) => onChange(columns.map((c, j) => (j === i ? { ...c, ...patch } : c)))
  const move = (i: number, d: number) => {
    const next = [...columns]
    const [c] = next.splice(i, 1)
    next.splice(i + d, 0, c)
    onChange(next)
  }
  return (
    <div className="flex flex-col gap-2">
      {columns.map((c, i) => (
        <div key={i} className="flex flex-col gap-1 rounded-md border bg-muted/30 p-1.5">
          <div className="flex gap-1">
            <Input value={c.header} onChange={(e) => set(i, { header: e.target.value })} className="h-7 text-xs" aria-label="Header" />
            <select value={c.format ?? "text"} onChange={(e) => set(i, { format: e.target.value as ColumnFormat, ...(e.target.value === "link" && !c.link ? { link: "$detail" } : {}) })} className="h-7 rounded-md border bg-background px-1 text-[11px]" aria-label="Format">
              {FORMATS.map((f) => <option key={f}>{f}</option>)}
            </select>
            <Button variant="ghost" size="icon-xs" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
            <Button variant="ghost" size="icon-xs" aria-label="Move down" disabled={i === columns.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
            <Button variant="ghost" size="icon-xs" aria-label="Remove column" onClick={() => onChange(columns.filter((_, j) => j !== i))}><X /></Button>
          </div>
          <Input
            value={c.template ?? c.path ?? ""}
            onChange={(e) => {
              const v = e.target.value
              set(i, v.includes("{{") ? { template: v, path: undefined } : { path: v, template: undefined })
            }}
            placeholder="metadata.name or {{template}}"
            className="h-7 font-mono text-[11px]"
            aria-label="Path or template"
          />
          <Input
            value={c.description ?? ""}
            onChange={(e) => set(i, { description: e.target.value || undefined })}
            placeholder="What it shows, on hovering the header"
            className="h-7 text-[11px]"
            aria-label="Description"
          />
          {optional && i > 0 && (
            <label className="flex items-center gap-1.5 px-0.5 text-[11px] text-muted-foreground">
              <Checkbox checked={!!c.priority} onCheckedChange={(on) => set(i, { priority: on === true ? 1 : undefined })} />
              Optional: hidden until turned on from the table's columns menu
            </label>
          )}
          {optional && i > 0 && (
            <label className="flex items-center gap-1.5 px-0.5 text-[11px] text-muted-foreground">
              Filter
              <select
                value={c.filter === undefined ? "auto" : c.filter ? "always" : "never"}
                onChange={(e) => set(i, { filter: e.target.value === "auto" ? undefined : e.target.value === "always" })}
                className="h-6 rounded-md border bg-background px-1 text-[11px]"
                aria-label="Filter"
              >
                <option value="auto">when its values are few and repeat</option>
                <option value="always">always</option>
                <option value="never">never</option>
              </select>
            </label>
          )}
          {optional && i > 0 && c.filter !== false && (
            <Input
              value={c.filterDefault?.join(", ") ?? ""}
              onChange={(e) => {
                const values = e.target.value.split(",").map((v) => v.trim()).filter(Boolean)
                set(i, { filterDefault: values.length ? values : undefined })
              }}
              placeholder="Filtered at first by: values, comma-separated"
              className="h-7 text-[11px]"
              aria-label="Default filter values"
            />
          )}
        </div>
      ))}
      <Button variant="outline" size="xs" className="self-start" onClick={() => onChange([...columns, { header: "Column", path: "metadata.name" }])}>
        <Plus /> Column
      </Button>
    </div>
  )
}
