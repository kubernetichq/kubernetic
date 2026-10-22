// Vertical Pod Autoscalers on the GKE clusters, which serve the API on every
// cluster. Most only recommend (`Off`), the way teams start with one: the
// storefront's API asks for twice what it uses, its web for too little
// memory. Payments' worker and Prometheus are resized by the updater within
// bounds, and the canary's is too new to say anything yet.

import type { K8sObject } from "../../types"
import { parseQuantity } from "@/lib/quantity"
import { meta, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng } from "../rand"
import type { ClusterSeed } from "./fleet"

const API = "autoscaling.k8s.io/v1"

export const hasVpa = (c: ClusterSeed) => c.spec.provider === "gke"

interface VpaSeed {
  namespace: string
  kind: "Deployment" | "StatefulSet"
  name: string
  mode: "Off" | "Initial" | "Recreate" | "InPlaceOrRecreate"
  /** What its pods use, against what they request: below 1 is too much asked. */
  cpu: number
  memory: number
  /** Only some resources are controlled. */
  controlled?: ("cpu" | "memory")[]
  minAllowed?: Record<string, string>
  maxAllowed?: Record<string, string>
  /** Created too recently to have a recommendation. */
  fresh?: boolean
}

const SEEDS: VpaSeed[] = [
  { namespace: "storefront", kind: "Deployment", name: "storefront-api", mode: "Off", cpu: 0.42, memory: 0.55 },
  { namespace: "storefront", kind: "Deployment", name: "storefront-web", mode: "Initial", cpu: 0.8, memory: 1.6 },
  { namespace: "storefront", kind: "Deployment", name: "storefront-api-canary", mode: "Off", cpu: 1, memory: 1, fresh: true },
  { namespace: "payments", kind: "Deployment", name: "payments-worker", mode: "InPlaceOrRecreate", cpu: 1.3, memory: 0.9, minAllowed: { cpu: "100m", memory: "128Mi" }, maxAllowed: { cpu: "2", memory: "2Gi" } },
  { namespace: "search", kind: "StatefulSet", name: "elasticsearch", mode: "Off", cpu: 0.7, memory: 1.1, controlled: ["memory"] },
  { namespace: "monitoring", kind: "StatefulSet", name: "prometheus-k8s", mode: "Recreate", cpu: 0.6, memory: 1.25, maxAllowed: { cpu: "4", memory: "16Gi" } },
  { namespace: "argocd", kind: "Deployment", name: "argocd-repo-server", mode: "Off", cpu: 2.1, memory: 1.4 },
]

/** A quantity scaled by `f`, as the recommender writes them: millicores, and memory in k. */
function scaled(q: string | undefined, f: number, resource: "cpu" | "memory"): string {
  const v = (parseQuantity(q) ?? (resource === "cpu" ? 0.25 : 256 * 1024 ** 2)) * f
  return resource === "cpu" ? `${Math.max(1, Math.round(v * 1000))}m` : `${Math.round(v / 1000)}k`
}

function clamp(q: string, resource: "cpu" | "memory", min?: Record<string, string>, max?: Record<string, string>): string {
  const v = parseQuantity(q) ?? 0
  if (min?.[resource] && v < (parseQuantity(min[resource]) ?? 0)) return min[resource]
  if (max?.[resource] && v > (parseQuantity(max[resource]) ?? Infinity)) return max[resource]
  return q
}

export function vpaObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!hasVpa(c)) return []
  const t: BuildCtx = { ...ctx, r: rng(`vpa:${c.name}`) }
  const out: K8sObject[] = []
  for (const s of SEEDS) {
    const target = objs.find((o) => o.kind === s.kind && o.metadata.namespace === s.namespace && o.metadata.name === s.name)
    if (!target) continue
    const age = s.fresh ? 12 * MIN : t.r.int(5, 60) * DAY
    const containers: { name: string; resources?: { requests?: Record<string, string> } }[] = target.spec.template.spec.containers
    const app = containers[0]
    const policy = {
      containerPolicies: [
        {
          containerName: "*",
          ...(s.controlled ? { controlledResources: s.controlled } : {}),
          ...(s.minAllowed ? { minAllowed: s.minAllowed } : {}),
          ...(s.maxAllowed ? { maxAllowed: s.maxAllowed } : {}),
        },
        // Sidecars keep what they ask for.
        ...containers.slice(1).map((x) => ({ containerName: x.name, mode: "Off" })),
      ],
    }
    const vpa: K8sObject = {
      apiVersion: API,
      kind: "VerticalPodAutoscaler",
      metadata: meta(t, s.name, s.namespace, age, { labels: { app: target.metadata.labels?.app ?? s.name } }),
      spec: {
        targetRef: { apiVersion: "apps/v1", kind: s.kind, name: s.name },
        updatePolicy: { updateMode: s.mode, ...(s.mode !== "Off" ? { minReplicas: 1 } : {}) },
        resourcePolicy: policy,
      },
    }
    if (s.fresh) {
      vpa.status = {
        conditions: [
          { type: "RecommendationProvided", status: "False", lastTransitionTime: ago(age), reason: "NoRecommendation", message: "No recommendation is available yet: the recommender needs more samples of the pods' usage" },
          { type: "FetchingHistory", status: "True", lastTransitionTime: ago(age) },
        ],
      }
    } else {
      const req = app.resources?.requests ?? {}
      const rec = (resource: "cpu" | "memory", f: number) => clamp(scaled(req[resource], f * (s[resource] ?? 1), resource), resource, s.minAllowed, s.maxAllowed)
      const resources = (f: number) => Object.fromEntries((s.controlled ?? ["cpu", "memory"]).map((r) => [r, rec(r, f)]))
      const uncapped = Object.fromEntries((s.controlled ?? ["cpu", "memory"]).map((r) => [r, scaled(req[r], s[r], r)]))
      vpa.status = {
        recommendation: {
          containerRecommendations: [{ containerName: app.name, lowerBound: resources(0.7), target: resources(1), uncappedTarget: uncapped, upperBound: resources(2.4) }],
        },
        conditions: [
          { type: "RecommendationProvided", status: "True", lastTransitionTime: ago(age - 20 * MIN) },
          // Under a day of samples, the bounds are wide.
          ...(age < DAY ? [{ type: "LowConfidence", status: "True", lastTransitionTime: ago(age - 20 * MIN) }] : []),
        ],
      }
    }
    out.push(vpa)
    if (!s.fresh) {
      out.push({
        apiVersion: API,
        kind: "VerticalPodAutoscalerCheckpoint",
        metadata: meta(t, `${s.name}-${app.name}`, s.namespace, age),
        spec: { vpaObjectName: s.name, containerName: app.name },
        status: {
          lastUpdateTime: ago(t.r.int(1, 10) * MIN),
          version: "v3",
          firstSampleStart: ago(age),
          lastSampleStart: ago(t.r.int(0, 60) * 1000),
          totalSamplesCount: Math.round(age / MIN),
          cpuHistogram: { referenceTimestamp: ago(HOUR) },
          memoryHistogram: { referenceTimestamp: ago(DAY) },
        },
      })
    }
  }
  return out
}
