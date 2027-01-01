import { ArrowDown, ArrowUp, Plus, X } from "lucide-react"
import { arrayMove } from "@dnd-kit/sortable"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useResourceList } from "@/api/hooks"
import type { ClusterEnvironment, FieldSpec, OptionsFrom } from "@/api/idp"
import { ClusterBadge } from "@/components/atoms/ClusterBadge"
import { CronHint } from "@/components/atoms/CronText"
import { DynamicIcon, ICON_NAMES } from "@/components/atoms/DynamicIcon"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { isNamespaceName } from "@/lib/names"
import { yamlError } from "@/lib/formValues"
import { objectOptions, optionsQuery } from "@/lib/options"
import { getPath } from "@/lib/path"
import { cronError } from "@/lib/cron"
import { emptySealedValue, sealedError, type SealedValue } from "@/lib/seal"
import { slimPath, slimQuery, slimTemplate, slimWhere } from "@/lib/slim"
import { hasTemplate } from "@/lib/template"
import { cn } from "@/lib/utils"
import { matchesWhere } from "@/lib/where"
import { SealedControl, type SealingInfo } from "./SealedControl"
import { SelectField } from "./SelectField"
import { SortableItem, SortableList } from "./SortableList"

export interface FieldOptions {
  clusters?: { name: string; environment?: ClusterEnvironment; disabled?: boolean }[]
  /** Undefined until a cluster is picked; empty where they may not be listed. */
  namespaces?: string[]
  /** The namespaces may not be listed: one is typed instead. */
  namespacesForbidden?: boolean
  loading?: boolean
  /** What the form holds, read by `optionsFrom`'s query as `{{values.cluster}}`. */
  values?: Record<string, unknown>
  /** The object an action's inputs are for, read there as `{{object.metadata.name}}`. */
  object?: unknown
  /** For a `sealed` field: what its values are sealed with. */
  sealing?: SealingInfo
}

type Item = Record<string, unknown>

/** Set on an item of an `itemsFrom` list that may be left empty. */
export const OPTIONAL_ITEM = "$optional"

/** An item's fields as they are asked: those whose `when` its values match, none required where it may be left empty. */
function askedFields(field: FieldSpec, item: Item | undefined): FieldSpec[] {
  const shown = (field.fields ?? []).filter((f) => matchesWhere(item, f.when))
  return item?.[OPTIONAL_ITEM] ? shown.map((f) => (f.required ? { ...f, required: false } : f)) : shown
}

/** An item as it starts: each of its fields at its default, nested lists empty rather than absent, so it has the shape its object expects. */
export const blankItem = (fields: FieldSpec[], from: Item = {}): Item =>
  fields.reduce<Item>((item, f) => (itemValue(item, f) !== undefined ? item : f.default !== undefined ? withItemValue(item, f, structuredClone(f.default)) : f.type === "list" && !f.when ? withItemValue(item, f, []) : item), from)

/** For a list of plain values in a list's item (`path: values[*]`): the field each of them is. */
const plainField = (f: FieldSpec) => (f.type === "list" && f.path?.endsWith("[*]") ? f.fields?.[0]?.name : undefined)
const itemPath = (f: FieldSpec) => f.path?.replace(/\[\*\]$/, "")

/** Where a field's value is in a list's item: at its `path`, else under its name. */
function itemValue(item: Item | undefined, f: FieldSpec): unknown {
  const v = f.path ? getPath(item, itemPath(f)) : item?.[f.name]
  const plain = plainField(f)
  return plain && Array.isArray(v) ? v.map((x) => ({ [plain]: x })) : v
}

/** `item` with `v` there; an empty value is dropped, and so is an object left with nothing in it. */
function withItemValue(item: Item, f: FieldSpec, value: unknown): Item {
  const plain = plainField(f)
  const v = plain && Array.isArray(value) ? value.map((x: Item) => x[plain] ?? "") : value
  const set = (o: Item, [key, ...rest]: string[]): Item => {
    const at = o[key]
    const value = rest.length ? set(at && typeof at === "object" ? (at as Item) : {}, rest) : v
    const next = { ...o, [key]: value }
    if (value === undefined || value === "" || (rest.length && !Object.keys(value as Item).length)) delete next[key]
    return next
  }
  return set(item, f.path ? itemPath(f)!.split(".") : [f.name])
}

/**
 * Picks a select's only choice while nothing is picked: there is nothing to
 * decide. Not where it may be left empty, which says something of its own, nor while `choices` is still loading (undefined) or the field is locked.
 */
function usePickSole(choices: string[] | undefined, value: unknown, onChange: (v: unknown) => void, disabled?: boolean) {
  const sole = choices?.length === 1 ? choices[0] : undefined
  const empty = value === undefined || value === null || value === ""
  useEffect(() => {
    if (sole !== undefined && empty && !disabled) onChange(sole)
  }, [sole, empty, disabled, onChange])
}

const optionValue = (o: string | { value: string }) => (typeof o === "string" ? o : o.value)

/** An option shown by its label, its value beside it where that says something else. */
const labelled = (o: { value: string; label: string }) => ({ value: o.value, keywords: [o.label], label: o.label === o.value ? o.value : <span className="flex items-baseline gap-2">{o.label}<span className="font-mono text-[11px] text-muted-foreground">{o.value}</span></span> })

/** Whether its options are told by the objects' metadata alone, which is then all that is asked for. */
function readsMetadata(from: OptionsFrom): boolean {
  const reads = (p: string | undefined) => (p && hasTemplate(p) ? slimTemplate(p, from.query) : slimPath(p, from.query))
  return !from.path && !from.default && reads(from.value) && reads(from.label) && slimWhere(from.query.where, from.query) && !from.order?.length
}

/** A select whose options are the objects a query lists, once the fields the query reads are filled in. */
function QuerySelect({ id, describedBy, field, value, onChange, disabled, values, object }: { id: string; describedBy?: string; field: FieldSpec; value: unknown; onChange: (v: unknown) => void; disabled?: boolean; values?: Record<string, unknown>; object?: unknown }) {
  const from = field.optionsFrom!
  const { query, path, missing } = optionsQuery(from, { values, object })
  const waiting = missing.length > 0
  const list = useResourceList(waiting ? null : slimQuery(query, readsMetadata(from)))
  const options: { value: string; label: string }[] = objectOptions(from, list.data?.items ?? [], query, path)
  const has = (v: unknown) => options.some((o) => o.value === v)
  // Asked again for something else (another package picked), what was picked of the last goes unless
  // it is there too. What the form opened with stays, whatever the list says.
  const asked = JSON.stringify([query, path])
  const answered = useRef<string>(undefined)
  const gone = !!value && !has(value)
  useEffect(() => {
    if (waiting || !list.data) return
    const moved = answered.current !== undefined && answered.current !== asked
    answered.current = asked
    if (moved && gone && !disabled) onChange(undefined)
  }, [waiting, list.data, asked, gone, disabled, onChange])
  const start = from.default && field.required ? getPath(list.data?.items.find((o) => matchesWhere(o, query.where)), from.default) : undefined
  // Nothing to pick says where it was looked for: another namespace may have some.
  const none = list.data && !options.length ? (query.namespace ? `None in ${query.namespace}` : "None there") : undefined
  // One that may be left empty stays so: empty says something of its own (the default storage location).
  usePickSole(list.data && field.required ? (has(start) ? [String(start)] : options.map((o) => o.value)) : undefined, value, onChange, disabled)
  // A value the list no longer has (deleted, or not visible to this user) stays selectable, so it isn't silently lost.
  if (typeof value === "string" && value && !has(value)) options.unshift({ value, label: value })
  // One that may be left empty can be emptied again.
  const empty = !field.required && !!value ? [{ value: "", label: <span className="text-muted-foreground">{field.placeholder ?? "None"}</span> }] : []
  return (
    <SelectField
      id={id}
      describedBy={describedBy}
      value={value as string | undefined}
      disabled={disabled || list.isPending}
      placeholder={waiting ? "Fill in the fields before it" : list.isPending ? "Loading…" : (none ?? field.placeholder ?? "Select…")}
      options={[...empty, ...options.map(labelled)]}
      onChange={(v) => onChange(v || undefined)}
    />
  )
}

/**
 * A namespace, one of those a query's objects name (`optionsFrom`): those with
 * an OperatorGroup. It starts at the first of them unless the top bar's is one.
 * `fallback`, any namespace, where there are none or they may not be listed.
 */
function NamespaceSelect({ id, describedBy, field, value, onChange, disabled, values, fallback }: { id: string; describedBy?: string; field: FieldSpec; value: unknown; onChange: (v: unknown) => void; disabled?: boolean; values?: Record<string, unknown>; fallback: ReactNode }) {
  const from = field.optionsFrom!
  const { query, missing } = optionsQuery(from, { values })
  const waiting = missing.length > 0
  const list = useResourceList(waiting ? null : query)
  const names = objectOptions(from, list.data?.items ?? [], query).map((o) => o.value)
  const start = names.length && !names.includes(String(value ?? "")) ? names[0] : undefined
  useEffect(() => {
    if (start && !disabled) onChange(start)
  }, [start, disabled, onChange])
  // Editing, where it is stays said, one of them or not.
  if (disabled || waiting || (!list.isPending && !names.length)) return fallback
  return <SelectField id={id} describedBy={describedBy} value={start ? undefined : (value as string | undefined)} disabled={list.isPending} placeholder={list.isPending ? "Loading…" : "Select a namespace"} options={names.map((n) => ({ value: n, label: n }))} onChange={onChange} />
}

let lastKey = 0
const newKey = () => `item-${++lastKey}`

/**
 * A repeatable group of fields. Items reorder by dragging their handle, or
 * with the arrows; empty values are dropped so optional fields stay unset.
 */
function ListControl({ id, field, value, onChange, disabled, showErrors, values }: { id: string; field: FieldSpec; value: unknown; onChange: (v: unknown) => void; disabled?: boolean; showErrors: boolean; values?: Record<string, unknown> }) {
  // An item's select reads the form's values (`optionsFrom`), as one outside a list does.
  const options = useMemo(() => ({ values }), [values])
  const items = Array.isArray(value) ? (value as Item[]) : []
  // Stable keys, so an item's controls move with it rather than staying at its old index.
  const [storedKeys, setKeys] = useState<string[]>(() => items.map(newKey))
  let keys = storedKeys
  if (keys.length !== items.length) {
    // The value changed from outside (a reset, an edit read back): one key per item again.
    keys = [...keys.slice(0, items.length), ...Array.from({ length: Math.max(0, items.length - keys.length) }, newKey)]
    setKeys(keys)
  }
  const noun = field.itemLabel ?? "item"
  const sub = field.fields ?? []
  const move = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || to >= items.length) return
    setKeys(arrayMove(keys, from, to))
    onChange(arrayMove(items, from, to))
  }
  const remove = (i: number) => {
    setKeys(keys.filter((_, j) => j !== i))
    onChange(items.filter((_, j) => j !== i))
  }
  const setItem = (i: number, f: FieldSpec, v: unknown) => onChange(items.map((x, j) => (j === i ? withItemValue(x, f, v) : x)))
  const add = () => {
    setKeys([...keys, newKey()])
    onChange([...items, blankItem(sub)])
  }
  // Items of a single plain field are rows of just that control, without a card or repeated label.
  const compact = sub.length === 1 && sub[0].type !== "list"
  const rowButtons = (i: number) => (
    <>
      <Button type="button" variant="ghost" size="icon-xs" aria-label={`Move ${noun} up`} disabled={disabled || i === 0} onClick={() => move(i, i - 1)}><ArrowUp /></Button>
      <Button type="button" variant="ghost" size="icon-xs" aria-label={`Move ${noun} down`} disabled={disabled || i === items.length - 1} onClick={() => move(i, i + 1)}><ArrowDown /></Button>
      <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${noun}`} disabled={disabled} onClick={() => remove(i)}><X /></Button>
    </>
  )
  // Another object's list (`itemsFrom`): each entry as it is there, asked for what it lacks.
  if (field.itemsFrom) {
    return (
      <div className="flex flex-col gap-2">
        {items.map((item, i) => {
          const asked = askedFields(field, item)
          const title = String(item[field.itemTitle ?? "name"] ?? `${noun} ${i + 1}`)
          const help = field.itemHelp ? item[field.itemHelp] : undefined
          return (
            <div key={title} role="group" aria-label={title} className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-2.5">
              <div className="flex flex-col gap-0.5">
                <span className="font-mono text-xs font-medium">
                  {title}
                  {!item[OPTIONAL_ITEM] && <span className="text-status-critical" aria-hidden>*</span>}
                </span>
                {!!help && <span className="text-xs text-muted-foreground">{String(help)}</span>}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {asked.map((f) => (
                  <div key={f.name} className={cn((asked.length === 1 || WIDE.has(f.type)) && "sm:col-span-2")}>
                    <FieldControl
                      field={f}
                      idPrefix={`${id}-${i}`}
                      hideLabel={asked.length === 1}
                      value={itemValue(item, f)}
                      onChange={(v) => setItem(i, f, v)}
                      error={showErrors ? validateField(f, itemValue(item, f)) : undefined}
                      options={options}
                      disabled={disabled}
                      clearable={!!item[OPTIONAL_ITEM]}
                    />
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      <SortableList ids={keys} onMove={move}>
        <div className="flex flex-col gap-2">
          {items.map((item, i) => (
            <SortableItem key={keys[i]} id={keys[i]} label={`Reorder ${noun} ${i + 1}`} disabled={disabled}>
              {({ handle, dragging }) => {
                if (compact) {
                  const f = sub[0]
                  return (
                    <div className={cn("flex items-start gap-1 rounded-md transition-shadow", dragging && "bg-card dark:bg-background shadow-lg ring-1 ring-border")}>
                      <div className="flex h-8 items-center">{handle}</div>
                      <div className="min-w-0 flex-1">
                        <FieldControl field={f} idPrefix={`${id}-${keys[i]}`} hideLabel value={itemValue(item, f)} onChange={(v) => setItem(i, f, v)} error={showErrors ? validateField(f, itemValue(item, f)) : undefined} options={options} disabled={disabled} />
                      </div>
                      <div className="flex h-8 items-center">{rowButtons(i)}</div>
                    </div>
                  )
                }
                const titled = sub.find((f) => f.name === field.itemTitle)
                const title = titled ? itemValue(item, titled) : field.itemTitle ? item[field.itemTitle] : undefined
                return (
                  <div className={cn("rounded-lg border bg-muted/20 transition-shadow", dragging && "bg-card dark:bg-background shadow-lg ring-1 ring-border")}>
                    <div className="flex items-center gap-1 border-b py-1 pr-1 pl-1">
                      {handle}
                      <span className="min-w-0 flex-1 truncate text-xs font-medium">
                        {title ? String(title) : <span className="text-muted-foreground capitalize">{noun} {i + 1}</span>}
                      </span>
                      {rowButtons(i)}
                    </div>
                    <div className="grid grid-cols-1 gap-3 p-2.5 sm:grid-cols-2">
                      {askedFields(field, item).map((f) => (
                        <div key={f.name} className={cn(WIDE.has(f.type) && "sm:col-span-2")}>
                          <FieldControl
                            field={f}
                            idPrefix={`${id}-${keys[i]}`}
                            value={itemValue(item, f)}
                            onChange={(v) => setItem(i, f, v)}
                            error={showErrors ? validateField(f, itemValue(item, f)) : undefined}
                            options={options}
                            disabled={disabled}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )
              }}
            </SortableItem>
          ))}
        </div>
      </SortableList>
      {!items.length && <p className="text-xs text-muted-foreground">No {noun}s yet.</p>}
      <Button type="button" variant="outline" size="xs" className="self-start capitalize" disabled={disabled} onClick={add}>
        <Plus /> {noun}
      </Button>
    </div>
  )
}

/** Field types laid out across the full width of a form. */
export const WIDE = new Set<FieldSpec["type"]>(["keyvalue", "textarea", "list", "sealed"])

/** Renders one field of a Form or action. Options for cluster/namespace are passed in. */
export function FieldControl({
  field,
  value,
  onChange,
  error,
  options,
  disabled,
  idPrefix = "field",
  hideLabel,
  autoFocus,
  clearable,
}: {
  field: FieldSpec
  value: unknown
  onChange: (v: unknown) => void
  error?: string
  options?: FieldOptions
  disabled?: boolean
  /** Keeps ids unique when the same field renders more than once (list items). */
  idPrefix?: string
  /** Leaves the label to assistive tech, for rows where it would repeat (one-field list items). */
  hideLabel?: boolean
  /** A select offers "None", which leaves it empty. */
  clearable?: boolean
  /** Focuses a text, number or textarea field when it mounts. */
  autoFocus?: boolean
}) {
  const id = `${idPrefix}-${field.name}`
  const describedBy = error ? `${id}-error` : field.help ? `${id}-help` : undefined
  const choices =
    field.type === "select" && !field.optionsFrom
      ? field.required ? field.options?.map(optionValue) : undefined
      : field.type === "cluster" && !options?.loading
        ? options?.clusters?.filter((c) => !c.disabled).map((c) => c.name)
        : field.type === "namespace" && !field.optionsFrom && !options?.loading
          ? options?.namespaces
          : undefined
  usePickSole(choices, value, onChange, disabled)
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
          autoFocus={autoFocus}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
          className="h-8 text-[13px]"
        />
      )
      break
    case "textarea":
      control = (
        <Textarea id={id} value={String(value ?? "")} placeholder={field.placeholder} disabled={disabled} autoFocus={autoFocus} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)} className="min-h-20 font-mono text-xs" />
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
      control = field.optionsFrom ? (
        <QuerySelect id={id} describedBy={describedBy} field={field} value={value} onChange={onChange} disabled={disabled} values={options?.values} object={options?.object} />
      ) : (
        <SelectField
          id={id}
          describedBy={describedBy}
          value={value as string | undefined}
          disabled={disabled}
          options={[
            ...(clearable ? [{ value: "", label: <span className="text-muted-foreground">None</span> }] : []),
            // What an object edited has stays selectable, though no longer offered (an older version).
            ...(typeof value === "string" && value && !field.options?.some((o) => optionValue(o) === value) ? [value] : []).map((v) => ({ value: v, label: v })),
            ...(field.options ?? []).map((o) => (typeof o === "string" ? { value: o, label: o } : labelled(o))),
          ]}
          onChange={onChange}
        />
      )
      break
    case "icon":
      control = (
        <SelectField
          id={id}
          describedBy={describedBy}
          value={value as string | undefined}
          disabled={disabled}
          placeholder="Default"
          options={[...(field.required ? [] : [{ value: "", label: <span className="text-muted-foreground">Default</span> }]), ...ICON_NAMES.map((n) => ({ value: n, label: <span className="flex items-center gap-2"><DynamicIcon name={n} />{n}</span> }))]}
          onChange={onChange}
        />
      )
      break
    case "list":
      control = <ListControl id={id} field={field} value={value} onChange={onChange} disabled={disabled} showErrors={!!error} values={options?.values} />
      break
    case "sealed":
      control = <SealedControl id={id} value={(value as SealedValue | undefined) ?? emptySealedValue()} onChange={onChange} disabled={disabled} sealing={options?.sealing} />
      break
    case "cluster":
      control = (
        <SelectField
          id={id}
          describedBy={describedBy}
          value={value as string | undefined}
          disabled={disabled || options?.loading}
          placeholder={options?.loading ? "Loading clusters…" : "Select a cluster"}
          options={(options?.clusters ?? []).map((c) => ({ value: c.name, disabled: c.disabled, label: <ClusterBadge name={c.name} environment={c.environment} /> }))}
          onChange={onChange}
        />
      )
      break
    case "namespace": {
      const names = [...(options?.namespaces ?? [])]
      // One typed rather than listed stays picked: who may not list namespaces may still create in one.
      if (typeof value === "string" && value && !names.includes(value)) names.unshift(value)
      control = (
        <SelectField
          id={id}
          describedBy={describedBy}
          value={value as string | undefined}
          disabled={disabled || options?.loading || !options?.namespaces}
          placeholder={options?.loading ? "Loading namespaces…" : !options?.namespaces ? "Pick a cluster first" : options.namespacesForbidden ? "Type a namespace" : "Select a namespace"}
          options={names.map((n) => ({ value: n, label: n }))}
          custom={(typed) => (isNamespaceName(typed) ? { value: typed, label: <span>Use <span className="font-mono text-xs">{typed}</span></span> } : null)}
          onChange={onChange}
        />
      )
      if (field.optionsFrom) control = <NamespaceSelect id={id} describedBy={describedBy} field={field} value={value} onChange={onChange} disabled={disabled} values={options?.values} fallback={control} />
      break
    }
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
        <Input id={id} value={String(value ?? "")} placeholder={field.placeholder} disabled={disabled} autoFocus={autoFocus} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)} className="h-8 text-[13px]" />
      )
  }
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5")}>
      <Label htmlFor={id} className={cn("text-xs font-medium", hideLabel && "sr-only")}>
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
          {field.format === "cron" && typeof value === "string" && value && <><CronHint expression={value} />{" "}</>}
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
  if (field.type === "sealed") return sealedError(value as SealedValue, field.required)
  if (field.type === "number") {
    const n = Number(value)
    if (!Number.isFinite(n)) return `${field.label} must be a number.`
    if (field.min !== undefined && n < field.min) return `Must be at least ${field.min}.`
    if (field.max !== undefined && n > field.max) return `Must be at most ${field.max}.`
  }
  if (field.pattern && typeof value === "string" && !new RegExp(field.pattern).test(value)) {
    return field.patternMessage ?? `Must match ${field.pattern}.`
  }
  if (field.format === "yaml" && typeof value === "string") return yamlError(value)
  if (field.format === "cron" && typeof value === "string") return cronError(value)
  if (field.type === "keyvalue" && Object.keys(value as object).some((k) => !k)) return "Keys can't be empty."
  if (field.type === "list") {
    const items = Array.isArray(value) ? (value as Item[]) : []
    if (field.required && !items.length) return `Add at least one ${field.itemLabel ?? "item"}.`
    for (const [i, item] of items.entries()) {
      for (const f of askedFields(field, item)) {
        const err = validateField(f, itemValue(item, f))
        if (err) return `${field.itemsFrom ? item[field.itemTitle ?? "name"] : `${field.itemLabel ?? "Item"} ${i + 1}`}: ${err}`
      }
    }
  }
  return undefined
}
