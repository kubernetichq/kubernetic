import { useEffect, useState, type ReactNode } from "react"
import type { TypeRequirement } from "@/api/idp"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { parseTypeName, typeName } from "@/lib/requires"
import { cn } from "@/lib/utils"

// Compact controls for the inspector panel.

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <Label className="text-[11px] font-medium text-muted-foreground">{label}</Label>
      {children}
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  )
}

export function TextField({ label, value, onChange, onBlur, placeholder, mono, hint }: { label: string; value: string | undefined; onChange: (v: string) => void; onBlur?: () => void; placeholder?: string; mono?: boolean; hint?: ReactNode }) {
  return (
    <Field label={label} hint={hint}>
      <Input value={value ?? ""} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} placeholder={placeholder} className={cn("h-7 text-xs", mono && "font-mono")} />
    </Field>
  )
}

/** A comma-separated list, parsed when the field loses focus so typing a separator isn't undone. */
export function ListField({ label, value, onChange, mono, hint }: { label: string; value: string[] | undefined; onChange: (v: string[]) => void; mono?: boolean; hint?: ReactNode }) {
  const joined = (value ?? []).join(", ")
  const [draft, setDraft] = useState(joined)
  useEffect(() => setDraft(joined), [joined])
  return (
    <Field label={label} hint={hint}>
      <Input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => onChange(draft.split(",").map((s) => s.trim()).filter(Boolean))}
        className={cn("h-7 text-xs", mono && "font-mono")}
      />
    </Field>
  )
}

/** `requires`: resource types, written as kubectl names (`applications.argoproj.io`). */
export function RequiresField({ value, onChange, hint }: { value: TypeRequirement[] | undefined; onChange: (v: TypeRequirement[] | undefined) => void; hint: ReactNode }) {
  return (
    <ListField
      label="Requires"
      value={value?.map(typeName)}
      onChange={(names) => {
        const types = names.flatMap((n) => parseTypeName(n) ?? [])
        onChange(types.length ? types : undefined)
      }}
      mono
      hint={hint}
    />
  )
}

export function AreaField({ label, value, onChange, rows = 6 }: { label: string; value: string | undefined; onChange: (v: string) => void; rows?: number }) {
  return (
    <Field label={label}>
      <Textarea value={value ?? ""} onChange={(e) => onChange(e.target.value)} rows={rows} className="font-mono text-xs" />
    </Field>
  )
}

export function SwitchField({ label, checked, onChange }: { label: string; checked: boolean | undefined; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <Switch checked={!!checked} onCheckedChange={onChange} />
    </label>
  )
}

export function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-b px-4 py-4 last:border-b-0">
      <div className="flex items-center justify-between">
        <h4 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{title}</h4>
        {action}
      </div>
      {children}
    </section>
  )
}
