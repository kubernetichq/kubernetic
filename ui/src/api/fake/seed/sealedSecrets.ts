// Sealed Secrets where no cloud secret manager is at hand: the edge cluster and
// the local one keep their credentials encrypted in Git, and on staging the
// payments team still has a few from before Vault. Each is unsealed by the
// controller in kube-system into a Secret of its name. A few things are off so
// the UI has something to show: on the edge, one was sealed for another
// cluster's controller, so nothing here can open it, and on staging one can't
// take over a Secret that was there before it.

import type { K8sObject } from "../../types"
import { makeEvent, meta, ownerRef, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng } from "../rand"
import type { ClusterSeed } from "./fleet"

const NS = "kube-system"
export const SEALED_SECRETS = "sealed-secrets-controller"
const KEY_LABEL = "sealedsecrets.bitnami.com/sealed-secrets-key"
const MASK = btoa("********")

export const isSealedSecret = (o: K8sObject) => o.kind === "SealedSecret" && o.apiVersion.startsWith("bitnami.com/")
export const hasSealedSecrets = (c: ClusterSeed) => c.namespaces.some((n) => n.workloads.some((w) => w.name === SEALED_SECRETS))

/** The fake controller's public certificate. Its key was never kept: the fake opens nothing, it looks at the shape alone. */
export const SEALING_CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIIC8jCCAdqgAwIBAgIUQoA8nXF+4zzBeSxuHZXs1/2rPpkwDQYJKoZIhvcNAQEL
BQAwGTEXMBUGA1UEAwwOc2VhbGVkLXNlY3JldHMwHhcNMjYxMjI4MjAzNTMzWhcN
NDYxMjIzMjAzNTMzWjAZMRcwFQYDVQQDDA5zZWFsZWQtc2VjcmV0czCCASIwDQYJ
KoZIhvcNAQEBBQADggEPADCCAQoCggEBAJvsEwA0dBq/YbBLGELGg2yylsUGKv5E
cHc22gfGqsGdmsN9m/MUC/cbxlvYFOUHTYNM4vvMc8OWbDJmtJ6X7M6o3Q2ZLnTw
U4XNTwn5efxVfKmCU0Y9z67D8qeq6+CtZI4Qb+EW9inr0LQEhUb1SMc9qBWLM3ZV
FUtuEBroaCtuPiuTYwsdKVLyeDjVGGRlGw0iL0/nuJ3YWT9Vyo7fcnizICYwVfSk
utNHlxDKP1cHR4cYnKpfORCUxUkfSsNoevekm4ZLEPRnJXim84cs4R7TgXAqoPSz
7mBwjledQ4OpdGNteQg/Nixnd0XQWz3EajTa2jyNUZZ2S21gDunl6DcCAwEAAaMy
MDAwHQYDVR0OBBYEFM9BqgCQ8ldrPvQi5xA8hMStaEXtMA8GA1UdEwEB/wQFMAMB
Af8wDQYJKoZIhvcNAQELBQADggEBAHYcIjOaZKzzpuk3Dy8z9+by5FdvdaoqF0P0
wGq+mWj+KZcyhKSirvlbJnjccCiLQm/Wg6FpUBiritSg99RM6k32iBEz4s/iS7FK
QrX/2JfNdPVIwOO131wHyB/0nnlww9sNDXcHoNuW62KUQwkLlzsutkgw04W45WUB
MDfsSKKySXV/ZErrbARrSeYQXGeH7Xurhe7aY0JxnKel/69Ks+LbqPl2ysjhia7m
sOWaE3hMNacxo7nFGzBmRH+a/L3QeD28DOhxupPcpDQDbL3ygr38jQs3j2kEsFsf
q/Fn2zvH9Z93mGWtJrWsciJUTeixZgwr7dkQ+4DQBPiARdn6R3k=
-----END CERTIFICATE-----
`

/** What the controller says it can't open, by the keys that failed. */
export const cantUnseal = (keys: string[]) => `no key could decrypt secret (${[...keys].sort().join(", ")})`
export const notManaged = (name: string) => `failed update: Resource "${name}" already exists and is not managed by SealedSecret`

/** The status it writes: its one condition says why in its message, and has no reason. */
export function syncedStatus(o: K8sObject, message: string | undefined, at: string) {
  return {
    conditions: [{ type: "Synced", status: message ? "False" : "True", ...(message ? { message } : {}), lastTransitionTime: at, lastUpdateTime: at }],
    observedGeneration: o.metadata.generation ?? 1,
  }
}

/** Whether a value has the shape of a sealed one: the length of a key in two bytes, that key, and something after it. */
export function looksSealed(value: unknown): boolean {
  try {
    const bytes = atob(String(value))
    const key = bytes.charCodeAt(0) * 256 + bytes.charCodeAt(1)
    return key >= 256 && bytes.length > 2 + key
  } catch {
    return false
  }
}

/** The Secret it makes of one, or keeps: its name and namespace, owned by it. */
export function unsealed(o: K8sObject, metadata: K8sObject["metadata"]): K8sObject {
  const template = o.spec?.template ?? {}
  return {
    apiVersion: "v1",
    kind: "Secret",
    metadata: {
      ...metadata,
      ...(template.metadata?.labels ? { labels: template.metadata.labels } : {}),
      ...(template.metadata?.annotations ? { annotations: template.metadata.annotations } : {}),
      ownerReferences: [ownerRef(o)],
    },
    type: template.type ?? "Opaque",
    data: { ...Object.fromEntries(Object.keys(template.data ?? {}).map((k) => [k, MASK])), ...Object.fromEntries(Object.keys(o.spec?.encryptedData ?? {}).map((k) => [k, MASK])) },
  }
}

interface SealedSeed {
  name: string
  namespace: string
  keys: string[]
  scope?: "namespace-wide" | "cluster-wide"
  type?: string
  /** Why it isn't synced, and since when; it made no Secret then. */
  failure?: { message: string; reason: "ErrUnsealFailed" | "ErrUpdateFailed"; event: string; since: number }
}

const seedsOf = (cluster: string): SealedSeed[] => {
  switch (cluster) {
    case "edge-ap-south-1":
      return [
        { name: "storefront-session", namespace: "storefront", keys: ["SESSION_SECRET", "CSRF_KEY"] },
        { name: "razorpay", namespace: "storefront", keys: ["KEY_ID", "KEY_SECRET", "WEBHOOK_SECRET"] },
        { name: "ghcr-pull", namespace: "storefront", keys: [".dockerconfigjson"], scope: "cluster-wide", type: "kubernetes.io/dockerconfigjson" },
        { name: "cdn-purge-token", namespace: "storefront", keys: ["token"], failure: { message: cantUnseal(["token"]), reason: "ErrUnsealFailed", event: `Failed to unseal: ${cantUnseal(["token"])}`, since: 5 * HOUR } },
        { name: "slack-webhook", namespace: "flux-system", keys: ["address"] },
        { name: "cloudflare-dns01", namespace: "cert-manager", keys: ["api-token"] },
      ]
    case "dev-kind":
      return [
        { name: "stripe-test-keys", namespace: "payments", keys: ["STRIPE_API_KEY", "STRIPE_WEBHOOK_SECRET"], scope: "namespace-wide" },
        { name: "ghcr-pull", namespace: "payments", keys: [".dockerconfigjson"], scope: "cluster-wide", type: "kubernetes.io/dockerconfigjson" },
      ]
    case "staging-eu-west-1":
      return [
        { name: "sandbox-bank-credentials", namespace: "payments", keys: ["username", "password"] },
        { name: "partner-sftp-key", namespace: "payments", keys: ["ssh-privatekey"], type: "kubernetes.io/ssh-auth", scope: "namespace-wide" },
        { name: "legacy-gateway-token", namespace: "payments", keys: ["token"], failure: { message: notManaged("legacy-gateway-token"), reason: "ErrUpdateFailed", event: 'Resource "legacy-gateway-token" already exists and is not managed by SealedSecret', since: 26 * HOUR } },
      ]
    default:
      return []
  }
}

export function sealedSecretsObjects(c: ClusterSeed, clusterCtx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!hasSealedSecrets(c)) return []
  // A random stream of its own, so nothing else of the cluster changes.
  const ctx: BuildCtx = { ...clusterCtx, r: rng(`${c.name}/sealed-secrets`) }
  const { r } = ctx
  const out: K8sObject[] = []
  const age = Math.max(3, c.ageDays - 3) * DAY

  // A key every 30 days, the newest seals and every one opens.
  for (let days = age; ; days -= 30 * DAY) {
    out.push({
      apiVersion: "v1",
      kind: "Secret",
      metadata: meta(ctx, `sealed-secrets-key${r.hash(5)}`, NS, days, { labels: { [KEY_LABEL]: "active" } }),
      type: "kubernetes.io/tls",
      data: { "tls.crt": MASK, "tls.key": MASK },
    })
    if (days <= 30 * DAY) break
  }

  const sealedValue = () => btoa(String.fromCharCode(1, 0, ...Array.from({ length: 256 + r.int(30, 90) }, () => r.int(0, 255))))
  for (const s of seedsOf(c.name)) {
    if (!c.namespaces.some((n) => n.name === s.namespace)) continue
    const annotations = s.scope ? { annotations: { [`sealedsecrets.bitnami.com/${s.scope}`]: "true" } } : {}
    const made = age - r.int(1, 3) * DAY
    const at = ago(s.failure?.since ?? made)
    const sealed: K8sObject = {
      apiVersion: "bitnami.com/v1alpha1",
      kind: "SealedSecret",
      metadata: meta(ctx, s.name, s.namespace, s.failure?.since ?? made, annotations),
      spec: {
        encryptedData: Object.fromEntries(s.keys.map((k) => [k, sealedValue()])),
        template: { metadata: { name: s.name, namespace: s.namespace, ...annotations }, ...(s.type ? { type: s.type } : {}) },
      },
    }
    sealed.status = syncedStatus(sealed, s.failure?.message, at)
    out.push(sealed)
    if (!s.failure) {
      out.push(unsealed(sealed, meta(ctx, s.name, s.namespace, made)))
      continue
    }
    if (s.failure.reason === "ErrUpdateFailed") {
      out.push({ apiVersion: "v1", kind: "Secret", metadata: meta(ctx, s.name, s.namespace, made), type: "Opaque", data: Object.fromEntries(s.keys.map((k) => [k, MASK])) })
    }
    out.push(makeEvent(ctx, sealed, "Warning", s.failure.reason, s.failure.event, { count: 6, ageMs: r.int(2, 40) * MIN, firstAgeMs: s.failure.since, source: "sealed-secrets" }))
  }

  // Its chart's Service carries the chart's labels; the workload's are the fake's.
  const service = objs.find((o) => o.kind === "Service" && o.apiVersion === "v1" && o.metadata.namespace === NS && o.metadata.name === SEALED_SECRETS)
  if (service) service.metadata.labels = { ...service.metadata.labels, "app.kubernetes.io/name": "sealed-secrets", "app.kubernetes.io/instance": "sealed-secrets" }
  return out
}

/** A line of the controller's log, in logfmt. */
export function sealedSecretsLogLine(objects: K8sObject[], r: ReturnType<typeof rng>, at: string): string {
  const mine = objects.filter(isSealedSecret)
  if (!mine.length) return `time=${at} level=INFO msg="HTTP server serving" addr=:8080`
  const o = r.pick(mine)
  const key = `${o.metadata.namespace}/${o.metadata.name}`
  const failed = o.status?.conditions?.[0]?.status === "False" ? String(o.status.conditions[0].message) : undefined
  return failed && r.next() < 0.6 ? `time=${at} level=ERROR msg="Error updating, will retry" key=${key} error=${JSON.stringify(failed)}` : `time=${at} level=INFO msg=Updating key=${key}`
}
