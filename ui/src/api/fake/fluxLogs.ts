import { displayStatus } from "@/lib/k8s"
import type { K8sObject } from "../types"
import type { Rng } from "./rand"

/** What each of Flux's controllers reconciles, by its Deployment's name. */
export const FLUX_CONTROLLERS: Record<string, string[]> = {
  "source-controller": ["GitRepository", "OCIRepository", "HelmRepository", "HelmChart", "Bucket"],
  "kustomize-controller": ["Kustomization"],
  "helm-controller": ["HelmRelease"],
  "notification-controller": ["Alert", "Provider", "Receiver"],
  "image-reflector-controller": ["ImageRepository", "ImagePolicy"],
  "image-automation-controller": ["ImageUpdateAutomation"],
  "source-watcher": ["ArtifactGenerator"],
}

/** The controller a container's image is, when it's one of Flux's. */
export function fluxController(image: string): string | undefined {
  const name = image.match(/ghcr\.io\/fluxcd\/([^:@]+)/)?.[1]
  return name && FLUX_CONTROLLERS[name] ? name : undefined
}

export const isFlux = (o: K8sObject) => /\.fluxcd\.io\//.test(o.apiVersion)

/** The controller that reconciles an object of Flux's. */
export function fluxControllerOf(o: K8sObject): string | undefined {
  return isFlux(o) ? Object.keys(FLUX_CONTROLLERS).find((c) => FLUX_CONTROLLERS[c].includes(o.kind)) : undefined
}

/** What a controller says of an object it just reconciled, by its Ready condition. */
function said(o: K8sObject, r: Rng): Record<string, unknown> {
  const ready = o.status?.conditions?.find((c: { type: string }) => c.type === "Ready")
  if (ready?.status === "False") return { level: "error", msg: "Reconciler error", error: ready.message }
  const took = `${r.int(80, 990)}.${r.int(100_000, 999_999)}ms`
  switch (o.kind) {
    case "Kustomization":
      return { level: "info", msg: `Reconciliation finished in ${took}, next run in ${o.spec.interval}`, revision: o.status?.lastAppliedRevision }
    case "HelmRelease":
      return { level: "info", msg: "release in-sync with desired state" }
    case "ImageRepository":
      return { level: "info", msg: `no new tags found, next scan in ${o.spec.interval}` }
    case "ImagePolicy":
      return { level: "info", msg: ready?.message }
    case "ImageUpdateAutomation":
      return { level: "info", msg: "repository up-to-date" }
    case "ArtifactGenerator":
      return { level: "info", msg: ready?.message }
    case "Receiver":
      return { level: "info", msg: `Reconciliation finished in ${took}, next run in ${o.spec.interval ?? "10m0s"}` }
    default:
      return { level: "info", msg: `artifact up-to-date with remote revision: '${o.status?.artifact?.revision}'` }
  }
}

/**
 * One of a Flux controller's JSON lines, about one of the objects it
 * reconciles, with the fields `flux logs --kind --name` filters by. The
 * notification controller names an Alert only where sending for it failed.
 */
export function fluxLogLine(controller: string, objects: K8sObject[], r: Rng, at: string): string {
  const ts = at
  const mine = objects.filter((o) => FLUX_CONTROLLERS[controller].includes(o.kind) && displayStatus(o) !== "Suspended")
  if (controller === "notification-controller") {
    const alert = mine.find((o) => o.kind === "Alert")
    const about = objects.filter((o) => o.kind === "Kustomization" || o.kind === "HelmRelease")
    if (alert && about.length && r.next() < 0.85) {
      const o = r.pick(about)
      const involved = { kind: o.kind, namespace: o.metadata.namespace, name: o.metadata.name, uid: o.metadata.uid, apiVersion: o.apiVersion }
      return JSON.stringify(
        r.next() < 0.1
          ? {
              level: "error", ts, logger: "event-server", msg: "failed to send notification", eventInvolvedObject: involved,
              alert: { name: alert.metadata.name, namespace: alert.metadata.namespace, providerName: alert.spec.providerRef.name },
              error: "postMessage failed: request failed with status code 429, too_many_requests",
            }
          : { level: "info", ts, logger: "event-server", msg: "discarding event, no alerts found for the involved object", eventInvolvedObject: involved },
      )
    }
  }
  const reconciled = mine.filter((o) => o.kind !== "Alert" && o.kind !== "Provider")
  if (!reconciled.length) return JSON.stringify({ level: "info", ts, logger: "runtime", msg: "attempting to acquire leader lease flux-system/leader-election..." })
  const o = r.pick(reconciled)
  const { level, msg, ...more } = said(o, r)
  const key = { name: o.metadata.name, namespace: o.metadata.namespace }
  return JSON.stringify({
    level, ts, msg,
    controller: o.kind.toLowerCase(), controllerGroup: o.apiVersion.split("/")[0], controllerKind: o.kind,
    [o.kind]: key, namespace: key.namespace, name: key.name,
    reconcileID: `${r.hash(8)}-${r.hash(4)}-${r.hash(4)}-${r.hash(12)}`,
    ...more,
  })
}
