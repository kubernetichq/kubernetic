import { Lock, Plus, RotateCcw, TriangleAlert, X } from "lucide-react"
import type { SealingController } from "@/api/types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { SEAL_SCOPES, type SealedEntry, type SealedValue, type SealScope } from "@/lib/seal"
import { SelectField } from "./SelectField"

/** With what a `sealed` field seals, and what keeps it from it. */
export interface SealingInfo {
  controllers?: SealingController[]
  loading: boolean
  waiting: boolean
  error?: Error
  picked?: SealingController
  notAfter?: Date
}

const nameOf = (c: SealingController) => `${c.namespace}/${c.name}`

/** Whose certificate seals the values: the cluster's one controller, one of several, or one given by hand. */
function Certificate({ id, value, onChange, disabled, sealing }: { id: string; value: SealedValue; onChange: (v: SealedValue) => void; disabled?: boolean; sealing: SealingInfo }) {
  const { controllers = [], picked } = sealing
  const byHand = value.certificate !== undefined
  const toggle = (
    <Button type="button" variant="link" size="xs" className="h-auto p-0 text-xs" disabled={disabled} onClick={() => onChange({ ...value, certificate: byHand ? undefined : "" })}>
      {byHand ? "Use the cluster's" : "Paste a certificate"}
    </Button>
  )
  if (byHand) {
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-certificate`} className="text-xs font-medium">Certificate</Label>
        <Textarea id={`${id}-certificate`} value={value.certificate} disabled={disabled} spellCheck={false} placeholder="-----BEGIN CERTIFICATE-----" className="max-h-40 min-h-20 font-mono text-xs" onChange={(e) => onChange({ ...value, certificate: e.target.value })} />
        <p className="text-xs text-muted-foreground">What <code>kubeseal --fetch-cert</code> prints for this cluster. {toggle}</p>
      </div>
    )
  }
  if (sealing.waiting) return <p className="text-xs text-muted-foreground">Pick a cluster to seal for its controller.</p>
  if (sealing.loading) return <p className="text-xs text-muted-foreground">Looking for the cluster's Sealed Secrets controller…</p>
  if (controllers.length > 1) {
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-controller`} className="text-xs font-medium">Controller</Label>
        <SelectField
          id={`${id}-controller`}
          value={value.controller}
          disabled={disabled}
          placeholder="Pick the controller to seal for"
          options={controllers.map((c) => ({ value: nameOf(c), label: c.certificate ? nameOf(c) : `${nameOf(c)} (no certificate)`, disabled: !c.certificate }))}
          onChange={(controller) => onChange({ ...value, controller: String(controller) })}
        />
        <p className="text-xs text-muted-foreground">Several Services here look like one. Only the one picked can open what you seal. {toggle}</p>
        {controllers.filter((c) => !c.certificate).map((c) => (
          <p key={nameOf(c)} className="text-xs break-words text-muted-foreground">
            <span className="font-mono">{nameOf(c)}</span> can't be picked, as it gave no certificate: {c.message}.
          </p>
        ))}
      </div>
    )
  }
  const why = sealing.error?.message ?? controllers[0]?.message
  if (!picked?.certificate) {
    return (
      <p className="flex gap-1.5 text-xs text-muted-foreground">
        <TriangleAlert className="mt-px size-3.5 shrink-0 text-status-warning" aria-hidden />
        <span className="min-w-0 break-words">
          {controllers[0] ? <>No certificate from <span className="font-mono">{nameOf(controllers[0])}</span>: {why}.</> : why ? <>Couldn't look for the controller: {why}.</> : "No Sealed Secrets controller found that you can see."} {toggle}
        </span>
      </p>
    )
  }
  return (
    <p className="text-xs text-muted-foreground">
      Encrypted in your browser with the certificate of <span className="font-mono select-text">{nameOf(picked)}</span>. Only it can read the values. {toggle}
    </p>
  )
}

/**
 * A SealedSecret's keys: each value typed is sealed as it is typed, and one
 * the object already has can be kept, replaced or taken out, never read.
 */
export function SealedControl({ id, value, onChange, disabled, sealing }: { id: string; value: SealedValue; onChange: (v: SealedValue) => void; disabled?: boolean; sealing?: SealingInfo }) {
  const { entries, scope } = value
  const set = (i: number, patch: Partial<SealedEntry>) => onChange({ ...value, entries: entries.map((e, j) => (j === i ? { ...e, ...patch } : e)) })
  const keeps = entries.some((e) => e.kept !== undefined && e.text === undefined)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        {entries.map((e, i) => (
          <div key={i} className="flex items-start gap-1.5">
            <Input value={e.key} aria-label="Key" placeholder="key" disabled={disabled} spellCheck={false} autoComplete="off" className="h-8 w-2/5 shrink-0 font-mono text-xs" onChange={(ev) => set(i, { key: ev.target.value })} />
            {e.text === undefined ? (
              <div className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-dashed px-2 text-xs text-muted-foreground">
                <Lock className="size-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate">Sealed</span>
                <Button type="button" variant="ghost" size="xs" className="-mr-1.5" aria-label={`Replace the value of ${e.key}`} disabled={disabled} onClick={() => set(i, { text: "" })}>Replace</Button>
              </div>
            ) : (
              // Never handed to a spelling service, nor remembered by the browser.
              <Textarea value={e.text} aria-label={`Value of ${e.key || "the key"}`} placeholder={e.kept === undefined ? "value" : "new value"} disabled={disabled} spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off" rows={1} className="max-h-48 min-h-8 min-w-0 flex-1 py-1.5 font-mono text-xs" onChange={(ev) => set(i, { text: ev.target.value })} />
            )}
            {e.kept !== undefined && e.text !== undefined && (
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Keep the value of ${e.key} as it was`} title="Keep it as it was" disabled={disabled} onClick={() => set(i, { text: undefined })}>
                <RotateCcw />
              </Button>
            )}
            <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${e.key || "key"}`} disabled={disabled} onClick={() => onChange({ ...value, entries: entries.filter((_, j) => j !== i) })}>
              <X />
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="xs" className="self-start" disabled={disabled} onClick={() => onChange({ ...value, entries: [...entries, { key: "", text: "" }] })}>
          <Plus /> Key
        </Button>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-scope`} className="text-xs font-medium">Scope</Label>
        <SelectField id={`${id}-scope`} value={scope} disabled={disabled || keeps} options={SEAL_SCOPES.map((s) => ({ value: s.value, label: s.label }))} onChange={(s) => onChange({ ...value, scope: s as SealScope })} />
        <p className="text-xs text-muted-foreground">
          {SEAL_SCOPES.find((s) => s.value === scope)?.help}
          {keeps && " Values already sealed open under this scope alone: replace them all to change it."}
        </p>
      </div>
      {sealing && <Certificate id={id} value={value} onChange={onChange} disabled={disabled} sealing={sealing} />}
    </div>
  )
}
