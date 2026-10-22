// CSI volume snapshots on the clouds' clusters, whose CSI drivers take them:
// a class per driver (production keeps a Retain one too), and nightly
// snapshots of Elasticsearch's data and the storefront's Redis, the last three
// nights of each, every one bound to its content. On prod-us last night's
// snapshot of one cache volume hit EBS's rate limit, and on staging the
// snapshot of the Elasticsearch volume that never bound waits for it.

import type { K8sObject } from "../../types"
import { makeEvent, meta, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng } from "../rand"
import type { ClusterSeed } from "./fleet"

const API = "snapshot.storage.k8s.io/v1"
const DRIVERS: Record<string, string> = { gke: "pd.csi.storage.gke.io", eks: "ebs.csi.aws.com" }
/** Volumes snapshotted nightly, by claim name. */
const NIGHTLY = /^data-(elasticsearch|storefront-cache)-\d+$/

export const hasSnapshots = (c: ClusterSeed) => c.spec.provider in DRIVERS

const GI = 1024 ** 3
const gi = (q: string) => Number(q.replace(/Gi$/, "")) * GI

export function snapshotObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!hasSnapshots(c)) return []
  // Its own random stream, so adding it doesn't change what the other seeds generate.
  const t: BuildCtx = { ...ctx, r: rng(`snapshots:${c.name}`) }
  const driver = DRIVERS[c.spec.provider]
  const gke = c.spec.provider === "gke"
  const out: K8sObject[] = []
  const classAge = Math.max(2, c.ageDays - 3) * DAY
  const cls = gke ? "pd-snapshot" : "ebs-snapshot"
  out.push({
    apiVersion: API,
    kind: "VolumeSnapshotClass",
    metadata: meta(t, cls, undefined, classAge, { annotations: { "snapshot.storage.kubernetes.io/is-default-class": "true" } }),
    driver,
    deletionPolicy: "Delete",
    parameters: gke ? { "storage-locations": c.spec.region } : { tagSpecification_1: `cluster=${c.name}` },
  })
  if (c.spec.environment === "production") {
    out.push({
      apiVersion: API,
      kind: "VolumeSnapshotClass",
      metadata: meta(t, `${cls}-retain`, undefined, classAge - DAY),
      driver,
      deletionPolicy: "Retain",
      parameters: gke ? { "storage-locations": "eu", "snapshot-type": "archive" } : { tagSpecification_1: `cluster=${c.name}`, tagSpecification_2: "retention=long" },
    })
  }

  const claims = objs.filter((o) => o.kind === "PersistentVolumeClaim" && NIGHTLY.test(o.metadata.name))
  for (const pvc of claims) {
    const pv = objs.find((o) => o.kind === "PersistentVolume" && o.metadata.name === pvc.spec.volumeName)
    const size = pvc.status?.capacity?.storage ?? pvc.spec.resources.requests.storage
    const app = pvc.metadata.name.replace(/^data-|-\d+$/g, "")
    for (let night = 0; night < 3; night++) {
      // Taken at 01:00 each night: the latest some hours ago.
      const age = (night * 24 + 3) * HOUR + t.r.int(0, 50) * MIN
      const date = new Date(Date.now() - age).toISOString().slice(0, 10).replace(/-/g, "")
      const name = `${pvc.metadata.name}-${date}`
      const vs: K8sObject = {
        apiVersion: API,
        kind: "VolumeSnapshot",
        metadata: meta(t, name, pvc.metadata.namespace, age, {
          labels: { app, "snapshot.acme.io/schedule": "nightly" },
          finalizers: ["snapshot.storage.kubernetes.io/volumesnapshot-as-source-protection", "snapshot.storage.kubernetes.io/volumesnapshot-bound-protection"],
        }),
        spec: { source: { persistentVolumeClaimName: pvc.metadata.name }, volumeSnapshotClassName: cls },
      }
      out.push(vs)
      if (pvc.status?.phase !== "Bound" || !pv) {
        // Nothing to snapshot until the claim binds: no content, and the controller says why.
        vs.metadata.finalizers = undefined
        vs.status = { readyToUse: false }
        out.push(
          makeEvent(t, vs, "Warning", "SnapshotContentCreationFailed", `Failed to create snapshot content with error snapshot controller failed to update ${name} on API server: the PVC ${pvc.metadata.name} is not yet bound to a PV, will not attempt to take a snapshot`, {
            count: t.r.int(20, 60),
            ageMs: 2 * MIN,
            firstAgeMs: age,
            source: "snapshot-controller",
          }),
        )
        continue
      }
      const handle = pv.spec.csi?.volumeHandle ?? (gke ? `projects/acme-${c.spec.environment}/zones/${c.spec.region}-b/disks/${pv.metadata.name}` : `vol-0${rng(pv.metadata.name).hash(16)}`)
      const failed = c.name === "prod-us-east-1" && night === 0 && pvc.metadata.name === "data-storefront-cache-2"
      const content: K8sObject = {
        apiVersion: API,
        kind: "VolumeSnapshotContent",
        metadata: meta(t, `snapcontent-${vs.metadata.uid}`, undefined, age, { finalizers: ["snapshot.storage.kubernetes.io/volumesnapshotcontent-bound-protection"] }),
        spec: {
          deletionPolicy: "Delete",
          driver,
          source: { volumeHandle: handle },
          volumeSnapshotClassName: cls,
          volumeSnapshotRef: { apiVersion: API, kind: "VolumeSnapshot", name, namespace: pvc.metadata.namespace, uid: vs.metadata.uid },
        },
        status: failed
          ? {
              readyToUse: false,
              error: {
                time: ago(age - MIN),
                message: `failed to take snapshot of the volume ${handle}: "rpc error: code = Internal desc = Could not create snapshot \\"snapshot-${vs.metadata.uid}\\": SnapshotCreationPerVolumeRateExceeded: The maximum per volume CreateSnapshot request rate has been exceeded. Use an increasing or variable sleep interval between requests."`,
              },
            }
          : {
              creationTime: (Date.now() - age + MIN) * 1_000_000,
              readyToUse: true,
              restoreSize: gi(size),
              snapshotHandle: gke ? `projects/acme-${c.spec.environment}/global/snapshots/snapshot-${vs.metadata.uid}` : `snap-0${t.r.hash(16)}`,
            },
      }
      out.push(content)
      vs.status = failed
        ? { boundVolumeSnapshotContentName: content.metadata.name, readyToUse: false, error: content.status.error }
        : { boundVolumeSnapshotContentName: content.metadata.name, creationTime: ago(age - MIN), readyToUse: true, restoreSize: size }
      if (failed) {
        out.push(
          makeEvent(t, vs, "Warning", "SnapshotCreationFailed", `Failed to create snapshot: ${content.status.error.message}`, { count: t.r.int(3, 9), ageMs: 25 * MIN, firstAgeMs: age, source: "snapshot-controller" }),
        )
      } else if (night === 0) {
        out.push(makeEvent(t, vs, "Normal", "SnapshotReady", `Snapshot ${pvc.metadata.namespace}/${name} is ready to use.`, { ageMs: age - MIN, source: "snapshot-controller" }))
      }
    }
  }
  return out
}
