import type { K8sObject } from "../types"
import type { Rng } from "./rand"

/** What Argo CD's controllers write about. */
export const isArgo = (o: K8sObject) => o.apiVersion.startsWith("argoproj.io/") && (o.kind === "Application" || o.kind === "ApplicationSet")

/** One of the application controller's JSON lines, naming the application as Argo CD 3 does. */
export function argoLogLine(objects: K8sObject[], r: Rng, at: string): string {
  const apps = objects.filter((o) => isArgo(o) && o.kind === "Application")
  if (!apps.length) return JSON.stringify({ level: "info", msg: "Application Controller starting", time: at })
  const o = r.pick(apps)
  const about = { "app-namespace": o.metadata.namespace, application: o.metadata.name, project: o.spec.project, time: at }
  const error = o.status?.conditions?.[0]?.message
  if (error) return JSON.stringify({ level: "error", msg: error, ...about })
  const msg = r.pick(["Refreshing app status (comparison expired, requesting refresh)", `No operation updates necessary to '${o.metadata.namespace}/${o.metadata.name}'. Skipping patch`, "Skipping auto-sync: application status is Synced", "Reconciliation completed"])
  return JSON.stringify({ level: "info", msg, ...about })
}
