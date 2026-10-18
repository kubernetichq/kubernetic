import { useEffect, useState, type ReactNode } from "react"
import { parse, stringify } from "yaml"
import type { TypeRequirement } from "@/api/idp"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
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

/**
 * A value too structured for its own controls (a patch, a list of conditions),
 * as YAML: read when the field loses focus, and kept as typed until it parses.
 * Empty is unset.
 */
export function YamlField({ label, value, onChange, hint, rows = 5 }: { label: string; value: unknown; onChange: (v: unknown) => void; hint?: ReactNode; rows?: number }) {
  const text = value === undefined ? "" : stringify(value, { lineWidth: 0 })
  const [draft, setDraft] = useState(text)
  const [error, setError] = useState<string>()
  useEffect(() => setDraft(text), [text])
  const commit = () => {
    try {
      onChange(draft.trim() ? parse(draft) : undefined)
      setError(undefined)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <Field label={label} hint={error ? <span className="text-destructive">{error}</span> : hint}>
      <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} rows={rows} spellCheck={false} aria-invalid={!!error} className="font-mono text-xs" />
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

/** A part of what a builder edits, in its outline: picked, the inspector edits it. */
export function OutlineEntry({ active, icon, label, detail, onClick }: { active: boolean; icon: string; label: string; detail?: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn("flex min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-accent", active && "bg-accent font-medium")}>
      <DynamicIcon name={icon} className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate">{label}</span>
      {detail !== undefined && <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">{detail}</span>}
    </button>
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

/** A portal object's name, as in its URL: an RFC 1123 label. */
const OBJECT_NAME = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/

/** A name from what it is called: `Payments team` → `payments-team`. */
export const nameFrom = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 63)
    .replace(/^-+|-+$/g, "")

/** Why `name` can't name a new object, if it can't: `taken` are the names it may not have. */
export function newNameError(name: string, taken: string[], noun: string): string | undefined {
  if (!name) return `A ${noun} needs a name.`
  if (!OBJECT_NAME.test(name)) return "Lowercase letters, digits and dashes, starting and ending with a letter or digit."
  if (taken.includes(name)) return `A ${noun} named “${name}” already exists.`
  return undefined
}

/** A new object's name, while it can still be given one: saved, it is fixed. */
export function NameField({ value, error, onChange, hint }: { value: string; error?: string; onChange: (v: string) => void; hint?: ReactNode }) {
  return (
    <TextField
      label="Name"
      mono
      value={value}
      onChange={onChange}
      hint={error ? <span className="text-destructive">{error}</span> : <>{hint} It can't be changed once saved.</>}
    />
  )
}
