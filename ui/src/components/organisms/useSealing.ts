import { useEffect, useMemo, useState } from "react"
import { useSealingControllers } from "@/api/hooks"
import type { Form } from "@/api/idp"
import type { K8sObject, SealingController, User } from "@/api/types"
import { parseApiVersion } from "@/lib/k8s"
import { parseCertificate, seal, sealedOutput, sealLabel, type SealedEntry, type SealedValue, type SealingCertificate } from "@/lib/seal"
import { renderDeep, renderString } from "@/lib/template"

type Values = Record<string, unknown>

export const isSealedSecret = (o: K8sObject) => o.kind === "SealedSecret" && parseApiVersion(o.apiVersion).group === "bitnami.com"

/** What a `sealed` field shows of the sealing: with which certificate, and what keeps it from it. */
export interface SealingState {
  controllers?: SealingController[]
  loading: boolean
  /** No cluster is picked yet, so none can be asked. */
  waiting: boolean
  /** Why the cluster's controllers couldn't be looked for. */
  error?: Error
  /** The controller whose certificate is used; none with a certificate given by hand. */
  picked?: SealingController
  notAfter?: Date
}

export const controllerName = (c: SealingController) => `${c.namespace}/${c.name}`

const seals = (e: SealedEntry) => e.text !== undefined && e.text !== "" && !!e.key

/**
 * Seals what is typed in a form's `sealed` field, as it is typed. `rendered`
 * is what its manifests, and everything else made of its values, are rendered
 * from: ciphertext in the field's place, so nothing can send on what was
 * typed. `pending` while a value isn't sealed yet, when nothing may be saved.
 */
export function useSealing(form: Form, values: Values, user: User | undefined): { rendered: Values; pending: boolean; problem?: string; state?: SealingState } {
  const field = form.spec.fields.find((f) => f.type === "sealed")?.name
  const value = field ? (values[field] as SealedValue | undefined) : undefined
  // Where the object goes, which is part of what is encrypted. The field itself is no part of it.
  const place = useMemo(() => {
    const ctx = { values: field ? { ...values, [field]: undefined } : values, user }
    const at = renderDeep(form.spec.resources.find(isSealedSecret)?.metadata, ctx)
    return { cluster: String(renderString(form.spec.cluster, ctx) ?? ""), namespace: at?.namespace, name: at?.name }
  }, [form, field, values, user])

  const asked = useSealingControllers(field && place.cluster ? place.cluster : undefined)
  const found = asked.data
  // One is used by itself only where it is the only one: anyone who may create a Service can name it as a controller's.
  const picked = value?.controller ? found?.find((c) => controllerName(c) === value.controller) : found?.length === 1 ? found[0] : undefined
  const byHand = value?.certificate !== undefined
  const pem = byHand ? value.certificate : picked?.certificate

  const { cert, problem } = useMemo((): { cert?: SealingCertificate; problem?: string } => {
    if (!value?.entries.some(seals)) return {}
    if (!pem) {
      if (byHand) return { problem: "Paste the controller's certificate, or use the cluster's." }
      if (!place.cluster || asked.isPending) return {}
      return { problem: found && found.length > 1 && !picked ? "Pick the controller to seal for." : "There is no certificate to seal with." }
    }
    try {
      const cert = parseCertificate(pem)
      if (cert.notAfter.getTime() < Date.now()) return { problem: "The certificate has expired: the controller has a newer one." }
      return { cert }
    } catch (err) {
      return { problem: (err as Error).message }
    }
  }, [value, pem, byHand, place.cluster, asked.isPending, found, picked])

  const placed = value?.scope === "cluster-wide" || (!!place.namespace && (value?.scope === "namespace-wide" || !!place.name))
  const label = value && placed ? sealLabel(value.scope, place.namespace ?? "", place.name ?? "") : undefined
  const signature = (e: SealedEntry) => JSON.stringify([pem, label, e.text])

  const [sealed, setSealed] = useState<{ bySignature: ReadonlyMap<string, string>; byKey: ReadonlyMap<string, string> }>({ bySignature: new Map(), byKey: new Map() })
  const [failure, setFailure] = useState<string>()
  useEffect(() => {
    if (!value || !cert || label === undefined) return
    const typed = value.entries.filter(seals)
    if (typed.every((e) => sealed.bySignature.has(signature(e)))) return
    let stale = false
    Promise.all(typed.map(async (e) => [e, sealed.bySignature.get(signature(e)) ?? (await seal(cert, e.text!, label))] as const)).then(
      (done) => {
        if (stale) return
        setFailure(undefined)
        setSealed({ bySignature: new Map(done.map(([e, v]) => [signature(e), v])), byKey: new Map(done.map(([e, v]) => [e.key, v])) })
      },
      (err: Error) => {
        if (!stale) setFailure(err.message)
      },
    )
    return () => {
      stale = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, cert, label, sealed])

  return useMemo(() => {
    if (!field || !value) return { rendered: values, pending: false }
    // While one is sealed again, the YAML keeps the last it showed; `pending` keeps that from being saved.
    const output = sealedOutput(value, (e) => sealed.bySignature.get(signature(e)) ?? sealed.byKey.get(e.key))
    return {
      rendered: { ...values, [field]: output },
      pending: value.entries.some((e) => seals(e) && !sealed.bySignature.has(signature(e))),
      problem: problem ?? failure,
      state: { controllers: found, loading: asked.isFetching && !found, waiting: !place.cluster, error: asked.error ?? undefined, picked: byHand ? undefined : picked, notAfter: cert?.notAfter },
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field, values, value, sealed, problem, failure, cert, label, pem, found, picked, byHand, asked.isFetching, asked.error, place.cluster])
}
