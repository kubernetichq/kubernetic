import { Plus, X } from "lucide-react"
import type { ClusterEnvironment, FieldSpec } from "@/api/idp"
import { ClusterBadge } from "@/components/atoms/ClusterBadge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { SelectField } from "./SelectField"

export interface FieldOptions {
  clusters?: { name: string; environment?: ClusterEnvironment; disabled?: boolean }[]
  namespaces?: string[]
  loading?: boolean
}

/** Renders one field of a ResourceForm or action. Options for cluster/namespace are passed in. */
export function FieldControl({
  field,
  value,
  onChange,
  error,
  options,
  disabled,
}: {
  field: FieldSpec
  value: unknown
  onChange: (v: unknown) => void
  error?: string
  options?: FieldOptions
  disabled?: boolean
}) {
  const id = `field-${field.name}`
  const describedBy = error ? `${id}-error` : field.help ? `${id}-help` : undefined
  let control
  switch (field.type) {
    case "number":
      control = (
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          value={value === undefined || value === null ? "" : String(value)}
          min={field.min}
          max={field.max}
          placeholder={field.placeholder}
          disabled={disabled}
          aria-invalid={!!error}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
          className="h-8 text-[13px]"
        />
      )
      break
    case "textarea":
      control = (
        <Textarea id={id} value={String(value ?? "")} placeholder={field.placeholder} disabled={disabled} aria-invalid={!!error} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)} className="min-h-20 font-mono text-xs" />
      )
      break
    case "boolean":
      control = (
        <div className="flex h-8 items-center">
          <Switch id={id} checked={!!value} disabled={disabled} onCheckedChange={(v) => onChange(v)} aria-describedby={describedBy} />
        </div>
      )
      break
    case "select":
      control = <SelectField id={id} value={value as string | undefined} disabled={disabled} options={(field.options ?? []).map((o) => ({ value: o, label: o }))} onChange={onChange} />
      break
    case "cluster":
      control = (
        <SelectField
          id={id}
          value={value as string | undefined}
          disabled={disabled || options?.loading}
          placeholder={options?.loading ? "Loading clusters…" : "Select a cluster"}
          options={(options?.clusters ?? []).map((c) => ({ value: c.name, disabled: c.disabled, label: <ClusterBadge name={c.name} environment={c.environment} /> }))}
          onChange={onChange}
        />
      )
      break
    case "namespace":
      control = (
        <SelectField
          id={id}
          value={value as string | undefined}
          disabled={disabled || options?.loading || !options?.namespaces?.length}
          placeholder={options?.loading ? "Loading namespaces…" : options?.namespaces?.length ? "Select a namespace" : "Pick a cluster first"}
          options={(options?.namespaces ?? []).map((n) => ({ value: n, label: n }))}
          onChange={onChange}
        />
      )
      break
    case "keyvalue": {
      const entries = Object.entries((value as Record<string, string>) ?? {})
      const set = (next: [string, string][]) => onChange(Object.fromEntries(next))
      control = (
        <div className="flex flex-col gap-1.5">
          {entries.map(([k, v], i) => (
            <div key={i} className="flex gap-1.5">
              <Input value={k} aria-label="Key" placeholder="key" disabled={disabled} className="h-8 font-mono text-xs" onChange={(e) => set(entries.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))} />
              <Input value={v} aria-label="Value" placeholder="value" disabled={disabled} className="h-8 font-mono text-xs" onChange={(e) => set(entries.map((x, j) => (j === i ? [x[0], e.target.value] : x)))} />
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove" disabled={disabled} onClick={() => set(entries.filter((_, j) => j !== i))}>
                <X />
              </Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="xs" className="self-start" disabled={disabled} onClick={() => set([...entries, ["", ""]])}>
            <Plus /> Add
          </Button>
        </div>
      )
      break
    }
    default:
      control = (
        <Input id={id} value={String(value ?? "")} placeholder={field.placeholder} disabled={disabled} aria-invalid={!!error} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)} className="h-8 text-[13px]" />
      )
  }
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5")}>
      <Label htmlFor={id} className="text-xs font-medium">
        {field.label}
        {field.required && <span className="text-status-critical" aria-hidden>*</span>}
      </Label>
      {control}
      {error ? (
        <p id={`${id}-error`} className="text-xs text-status-critical">
          {error}
        </p>
      ) : field.help ? (
        <p id={`${id}-help`} className="text-xs text-muted-foreground">
          {field.help}
        </p>
      ) : null}
    </div>
  )
}

/** Validates a value against its FieldSpec. Returns an error message or undefined. */
export function validateField(field: FieldSpec, value: unknown): string | undefined {
  const empty = value === undefined || value === null || value === ""
  if (field.required && empty) return `${field.label} is required.`
  if (empty) return undefined
  if (field.type === "number") {
    const n = Number(value)
    if (!Number.isFinite(n)) return `${field.label} must be a number.`
    if (field.min !== undefined && n < field.min) return `Must be at least ${field.min}.`
    if (field.max !== undefined && n > field.max) return `Must be at most ${field.max}.`
  }
  if (field.pattern && typeof value === "string" && !new RegExp(field.pattern).test(value)) {
    return field.patternMessage ?? `Must match ${field.pattern}.`
  }
  if (field.type === "keyvalue" && Object.keys(value as object).some((k) => !k)) return "Keys can't be empty."
  return undefined
}
