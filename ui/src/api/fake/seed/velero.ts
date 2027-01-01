// Velero on production and staging: nightly backups of everything and more
// frequent ones of payments, kept in each cluster's folder of the platform's
// bucket. On prod-us last night's nightly missed two volumes; on staging one
// location's bucket is gone, so the backup sent there never ran, and the
// search team's schedule is paused, which leaves their namespace uncovered.
// Staging's nightly copies volumes' files, production's payments one moves
// its volume snapshots' data to the bucket.

import { glob } from "@/lib/access"
import { cronError } from "@/lib/cron"
import { parseApiVersion } from "@/lib/k8s"
import { parseQuantity } from "@/lib/quantity"
import type { K8sObject } from "../../types"
import { makePod, meta, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng, type Rng } from "../rand"
import type { ClusterSeed } from "./fleet"

export const VELERO_GROUP = "velero.io"
export const VELERO_NS = "velero"
const API = `${VELERO_GROUP}/v1`

export const isVelero = (o: K8sObject) => parseApiVersion(o.apiVersion).group === VELERO_GROUP

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z")
const stamp = (ms: number) => iso(ms).replace(/[-:TZ]/g, "")

/** `72h` or `720h0m0s` in milliseconds. */
function durationMs(d: string): number {
  const unit: Record<string, number> = { h: HOUR, m: MIN, s: 1000 }
  return [...d.matchAll(/(\d+(?:\.\d+)?)([hms])/g)].reduce((ms, [, n, u]) => ms + Number(n) * unit[u], 0)
}

/** A Backup's spec as the server fills it in: what it leaves out is all of it, in the default location, for 30 days. */
export function backupSpec(spec: Record<string, unknown> | undefined, location: string): Record<string, unknown> {
  return { includedNamespaces: ["*"], snapshotMoveData: false, defaultVolumesToFsBackup: false, storageLocation: location, ttl: "720h0m0s", csiSnapshotTimeout: "10m0s", itemOperationTimeout: "4h0m0s", hooks: {}, ...spec }
}

/** What a finished backup or restore says, begun at `startedMs`. The server leaves out counts of zero. */
export function finished(kind: string, startedMs: number, tookMs: number, items: number, opts: { ttl?: string; errors?: number; warnings?: number; snapshots?: number } = {}): Record<string, unknown> {
  return {
    phase: opts.errors ? "PartiallyFailed" : "Completed",
    startTimestamp: iso(startedMs),
    completionTimestamp: iso(startedMs + tookMs),
    progress: { totalItems: items, [kind === "Backup" ? "itemsBackedUp" : "itemsRestored"]: items - (opts.errors ?? 0) },
    ...(opts.errors ? { errors: opts.errors } : {}),
    ...(opts.warnings ? { warnings: opts.warnings } : {}),
    ...(kind === "Backup" ? { version: 1, formatVersion: "1.1.0", expiration: iso(startedMs + durationMs(opts.ttl ?? "720h")) } : {}),
    ...(opts.snapshots ? { csiVolumeSnapshotsAttempted: opts.snapshots, csiVolumeSnapshotsCompleted: opts.snapshots - (opts.errors ?? 0) } : {}),
  }
}

/** Why the server won't take a schedule's cron expression, if it won't. */
export function invalidSchedule(expression: unknown): string | undefined {
  const cron = String(expression ?? "").trim()
  if (!cron) return "Schedule must be a non-empty valid Cron expression"
  if (cron.startsWith("@")) return undefined
  const fields = cron.split(/\s+/)
  if (fields.length !== 5) return `invalid schedule: expected exactly 5 fields, found ${fields.length}: [${fields.join(" ")}]`
  const error = cronError(cron)
  return error && `invalid schedule: ${error}`
}

/** Whether a backup or a restore of this spec takes what is in `ns`. */
export function takesNamespace(spec: K8sObject["spec"], ns: string): boolean {
  const included: string[] = spec?.includedNamespaces ?? ["*"]
  return (!included.length || included.some((p) => glob(p, ns))) && !(spec?.excludedNamespaces as string[] | undefined)?.some((p) => glob(p, ns))
}

/** A volume a pod mounts from a claim, as a node agent reads it. */
export interface MountedVolume {
  namespace: string
  pod: string
  node: string
  volume: string
  pvc: string
  bytes: number
  storageClass?: string
}

/** The bound claims in the namespaces a backup takes, each with the running pod that mounts it, as its workload's names say (the fake's pods list no volumes). */
export function mountedVolumes(objs: K8sObject[], spec: K8sObject["spec"]): MountedVolume[] {
  const pods = objs.filter((o) => o.kind === "Pod" && o.status?.phase === "Running" && takesNamespace(spec, o.metadata.namespace ?? ""))
  return objs.flatMap((claim) => {
    if (claim.kind !== "PersistentVolumeClaim" || claim.status?.phase !== "Bound") return []
    const { namespace = "", name: pvc } = claim.metadata
    // A StatefulSet's `data-<pod>`, CloudNativePG's `<pod>`, PGO's `<pod's StatefulSet>-pgdata`.
    const pod = pods.find((p) => p.metadata.namespace === namespace && (pvc === p.metadata.name || pvc.endsWith(`-${p.metadata.name}`) || pvc === p.metadata.name.replace(/-0$/, "-pgdata")))
    if (!pod) return []
    // About a third full, the same each time it is asked.
    const size = parseQuantity(claim.spec?.resources?.requests?.storage) ?? 2 ** 30
    return [{ namespace, pod: pod.metadata.name, node: String(pod.spec?.nodeName), volume: pvc.endsWith("pgdata") ? "postgres-data" : "data", pvc, bytes: Math.round(size * (0.2 + 0.25 * rng(`${namespace}/${pvc}`).next())), storageClass: claim.spec?.storageClassName }]
  })
}

/** The object by which a volume's data is copied for `parent`, a Backup or a Restore: its files, or with `moved` its snapshot's data. */
export function volumeCopy(parent: K8sObject, v: MountedVolume, moved: boolean, suffix: string, status: Record<string, unknown>): Omit<K8sObject, "metadata"> & { metadata: Partial<K8sObject["metadata"]> } {
  const backup = parent.kind === "Backup"
  const kind = moved ? (backup ? "DataUpload" : "DataDownload") : backup ? "PodVolumeBackup" : "PodVolumeRestore"
  const pod = { kind: "Pod", namespace: v.namespace, name: v.pod }
  const location = parent.spec?.storageLocation ?? "default"
  return {
    apiVersion: `${VELERO_GROUP}/${moved ? "v2alpha1" : "v1"}`,
    kind,
    metadata: {
      name: `${parent.metadata.name}-${suffix}`,
      namespace: parent.metadata.namespace,
      labels: { [backup ? "velero.io/backup-name" : "velero.io/restore-name"]: parent.metadata.name },
      ...(kind === "PodVolumeBackup" ? { annotations: { "velero.io/pvc-name": v.pvc } } : {}),
      ownerReferences: [{ apiVersion: API, kind: parent.kind, name: parent.metadata.name, uid: parent.metadata.uid ?? "", controller: true }],
    },
    spec: {
      backupStorageLocation: location,
      ...(kind === "PodVolumeBackup" ? { node: v.node, pod, volume: v.volume, uploaderType: "kopia" } : {}),
      ...(kind === "PodVolumeRestore" ? { pod, volume: v.volume, sourceNamespace: v.namespace, uploaderType: "kopia" } : {}),
      ...(kind === "DataUpload" ? { snapshotType: "CSI", sourceNamespace: v.namespace, sourcePVC: v.pvc, operationTimeout: "10m0s", csiSnapshot: { volumeSnapshot: `velero-${v.pvc}`, snapshotClass: "velero", storageClass: v.storageClass } } : {}),
      ...(kind === "DataDownload" ? { sourceNamespace: v.namespace, operationTimeout: "10m0s", targetVolume: { namespace: v.namespace, pvc: v.pvc, pv: "" } } : {}),
    },
    status: { node: v.node, ...status },
  }
}

/** What a finished copy of `bytes` says. */
export const copied = (startedMs: number, tookMs: number, bytes: number) => ({
  phase: "Completed",
  startTimestamp: iso(startedMs),
  completionTimestamp: iso(startedMs + tookMs),
  progress: { bytesDone: bytes, totalBytes: bytes },
})

/** Where a location keeps the data of a namespace's volumes: one repository for each. */
export const repositoryName = (ns: string, location: string) => `${ns}-${location}-kopia`
export const repositorySpec = (ns: string, location: string) => ({ backupStorageLocation: location, maintenanceFrequency: "1h0m0s", repositoryType: "kopia", volumeNamespace: ns })

export function veleroObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!c.namespaces.some((n) => n.name === VELERO_NS)) return []
  // Its own random stream, so adding it doesn't change what the other seeds generate.
  const t: BuildCtx = { ...ctx, r: rng(`velero:${c.name}`) }
  const aws = c.spec.provider === "eks"
  const age = Math.max(2, c.ageDays - 6) * DAY
  const out: K8sObject[] = []
  const add = (kind: string, name: string, ageMs: number, spec: Record<string, unknown>, status: Record<string, unknown> | undefined, labels?: Record<string, string>) => {
    const obj: K8sObject = { apiVersion: API, kind, metadata: meta(t, name, VELERO_NS, ageMs, labels ? { labels } : {}), spec, ...(status ? { status } : {}) }
    out.push(obj)
    return obj
  }

  const checked = () => ({ lastValidationTime: ago(t.r.int(5, 55) * 1000), lastSyncedTime: ago(t.r.int(5, 55) * 1000) })
  add(
    "BackupStorageLocation", "default", age,
    aws
      ? { provider: "aws", default: true, accessMode: "ReadWrite", objectStorage: { bucket: "acme-velero-us-east-1", prefix: c.name }, config: { region: "us-east-1" } }
      : { provider: "gcp", default: true, accessMode: "ReadWrite", objectStorage: { bucket: "platform-velero-backups", prefix: c.name } },
    { phase: "Available", ...checked() },
  )
  if (aws) add("VolumeSnapshotLocation", "default", age, { provider: "aws", config: { region: "us-east-1" } }, undefined)

  const backup = (name: string, ageMs: number, spec: Record<string, unknown>, status: Record<string, unknown>, schedule?: string) => {
    // The server writes down the snapshot locations it used.
    const full: Record<string, unknown> = { ...backupSpec(spec, "default"), ...(aws ? { volumeSnapshotLocations: ["default"] } : {}) }
    return add("Backup", name, ageMs, full, status, { ...(schedule ? { "velero.io/schedule-name": schedule } : {}), "velero.io/storage-location": String(full.storageLocation) })
  }

  /** A schedule due every `everyMs`, `atMs` past the epoch's first, with the last `keep` backups of it, the newest `skip` turns ago. */
  const schedule = (name: string, cron: string, everyMs: number, atMs: number, skip: number, keep: number, template: Record<string, unknown>, opts: { items: number; snapshots?: number; paused?: boolean; failedLast?: boolean }) => {
    const taken = Array.from({ length: keep }, (_, i) => ((Date.now() - atMs) % everyMs) + (skip + i) * everyMs).filter((ms) => ms < age)
    add("Schedule", name, age, { schedule: cron, template, ...(opts.paused ? { paused: true } : {}) }, { phase: "Enabled", ...(taken.length ? { lastBackup: iso(Date.now() - taken[0]) } : {}) })
    return taken.map((ms, i) => {
      const at = Date.now() - ms
      const missed = opts.failedLast && i === 0
      const status = finished("Backup", at, t.r.int(20, 240) * 1000, opts.items + t.r.int(-9, 9) - i, {
        ttl: String(template.ttl), snapshots: opts.snapshots, errors: missed ? 2 : 0, warnings: missed ? 3 : t.r.next() < 0.15 ? 1 : 0,
      })
      return backup(`${name}-${stamp(at)}`, ms, template, status, name)
    })
  }

  /** The hourly Jobs that maintain a repository, of which the server keeps three, the last done at `done`; the label alone says whose they are. */
  const maintenance = (repository: string, done: number) => {
    const labels = { "velero.io/repo-name": repository }
    for (const h of [0, 1, 2]) {
      const [from, to] = [done - h * HOUR - 9000, done - h * HOUR]
      const name = `${repository}-maintain-job-${from}`
      const mine = { "batch.kubernetes.io/job-name": name, "job-name": name }
      const podSpec = { restartPolicy: "Never", serviceAccountName: "velero-server", containers: [{ name: "velero-repo-maintenance-container", image: "velero/velero:v1.18.2", args: ["repo-maintenance"] }] }
      const job: K8sObject = {
        apiVersion: "batch/v1",
        kind: "Job",
        metadata: meta(t, name, VELERO_NS, Date.now() - from, { labels }),
        spec: { backoffLimit: 0, completions: 1, parallelism: 1, template: { metadata: { labels: { ...labels, ...mine } }, spec: podSpec } },
        status: { startTime: iso(from), completionTime: iso(to), succeeded: 1, conditions: [{ type: "Complete", status: "True", lastTransitionTime: iso(to) }] },
      }
      job.spec.selector = { matchLabels: { "batch.kubernetes.io/controller-uid": job.metadata.uid! } }
      Object.assign(job.spec.template.metadata.labels, job.spec.selector.matchLabels)
      const pod = makePod(t, job, job.spec.template, `${name}-${t.r.hash(5)}`, "Running", Date.now() - from)
      pod.status.phase = "Succeeded"
      pod.status.conditions = pod.status.conditions.map((x: { type: string }) => (x.type === "Ready" || x.type === "ContainersReady" ? { ...x, status: "False", reason: "PodCompleted" } : x))
      pod.status.containerStatuses = pod.status.containerStatuses.map((x: object) => ({ ...x, ready: false, started: false, restartCount: 0, lastState: undefined, state: { terminated: { exitCode: 0, reason: "Completed", startedAt: iso(from), finishedAt: iso(to) } } }))
      out.push(job, pod)
    }
  }

  /** The copies of a backup's or a restore's volumes, one after another. */
  const copies = (parent: K8sObject, moved: boolean, only?: (v: MountedVolume) => boolean) => {
    let at = Date.parse(parent.status!.startTimestamp) + 4000
    for (const v of mountedVolumes(objs, parent.spec).filter(only ?? (() => true))) {
      const took = 2000 + Math.round(v.bytes / 2 ** 28) * 1000
      const o = volumeCopy(parent, v, moved, t.r.hash(5), copied(at, took, v.bytes))
      out.push({ ...o, metadata: meta(t, o.metadata.name!, VELERO_NS, Date.now() - at, { labels: o.metadata.labels, annotations: o.metadata.annotations, ownerReferences: o.metadata.ownerReferences }) } as K8sObject)
      if (parent.kind === "Backup" && !out.some((r) => r.kind === "BackupRepository" && r.spec?.volumeNamespace === v.namespace)) {
        const done = Date.now() - t.r.int(5, 55) * MIN
        maintenance(repositoryName(v.namespace, "default"), done)
        add("BackupRepository", repositoryName(v.namespace, "default"), age - HOUR, repositorySpec(v.namespace, "default"), {
          phase: "Ready",
          lastMaintenanceTime: iso(done),
          recentMaintenance: [2, 1, 0].map((h) => ({ result: "Succeeded", startTimestamp: iso(done - h * HOUR - 9000), completeTimestamp: iso(done - h * HOUR) })),
        }, { "velero.io/repository-type": "kopia", "velero.io/storage-location": "default", "velero.io/volume-namespace": v.namespace })
      }
      at += took
    }
  }

  const prod = c.spec.environment === "production"
  // Staging's leaves search to the search team's own schedule, and monitoring to nobody.
  const nightly = schedule("nightly", "0 1 * * *", DAY, HOUR, 0, prod ? 14 : 5, prod
    ? { excludedNamespaces: ["kube-system", VELERO_NS], ttl: "720h" }
    : { excludedNamespaces: ["kube-system", VELERO_NS, "search", "monitoring"], defaultVolumesToFsBackup: true, ttl: "168h" }, {
    items: prod ? 1_480 : 910, snapshots: prod ? 9 : 0, failedLast: aws,
  })

  if (prod) {
    const taken = schedule("payments", "0 */6 * * *", 6 * HOUR, 0, 0, 12, { includedNamespaces: ["payments"], snapshotMoveData: true, ttl: "72h" }, { items: 142, snapshots: 3 })
    for (const b of taken.slice(0, 4)) copies(b, true)
    if (!aws) {
      const from = taken[3]
      // Out of a backup taken the day before, beside what runs now.
      const at = Date.now() - Date.parse(from.metadata.creationTimestamp!) - 25 * MIN
      add(
        "Restore", "payments-ledger-check", at,
        { backupName: from.metadata.name, includedNamespaces: ["payments"], namespaceMapping: { payments: "payments-check" }, existingResourcePolicy: "none", hooks: {}, itemOperationTimeout: "4h0m0s" },
        finished("Restore", Date.now() - at, 48_000, 131, { warnings: 2 }),
      )
    }
    return out
  }

  for (const b of nightly.slice(0, 3)) copies(b, false)
  // Sundays at 03:00 (the epoch was a Thursday), paused before the last one.
  schedule("search-weekly", "0 3 * * 0", 7 * DAY, 3 * DAY + 3 * HOUR, 1, 2, { includedNamespaces: ["search"], ttl: "720h" }, { items: 96, snapshots: 1, paused: true })
  add(
    "BackupStorageLocation", "archive", 60 * DAY,
    { provider: "gcp", accessMode: "ReadWrite", objectStorage: { bucket: "platform-velero-archive", prefix: c.name } },
    { phase: "Unavailable", message: 'BackupStorageLocation "archive" is unavailable: rpc error: code = Unknown desc = storage: bucket doesn\'t exist: googleapi: Error 404: The specified bucket does not exist., notFound', ...checked() },
  )
  const upgrade = backup("storefront-before-2.15", 2 * DAY + 3 * HOUR, { includedNamespaces: ["storefront"], ttl: "168h0m0s" }, finished("Backup", Date.now() - 2 * DAY - 3 * HOUR, 31_000, 118, { ttl: "168h", snapshots: 1 }))
  backup("storefront-archive", 2 * DAY + 4 * HOUR, { includedNamespaces: ["storefront"], storageLocation: "archive", ttl: "8760h0m0s" }, {
    phase: "FailedValidation", version: 1, formatVersion: "1.1.0", expiration: iso(Date.now() + 363 * DAY), validationErrors: unavailable("archive"),
  })
  const rollback = add(
    "Restore", "storefront-rollback", 2 * DAY + HOUR,
    { backupName: upgrade.metadata.name, includedNamespaces: ["storefront"], existingResourcePolicy: "update", hooks: {}, itemOperationTimeout: "4h0m0s" },
    finished("Restore", Date.now() - 2 * DAY - HOUR, 37_000, 118, { errors: 1, warnings: 4 }),
  )
  copies(rollback, false)
  return out
}

/** Why a backup to a location that is missing or can't be reached isn't run. */
export function unavailable(location: string, exists = true): string[] {
  return exists
    ? [`backup can't be created because BackupStorageLocation ${location} is in Unavailable status. please create a new backup after the BSL becomes available`]
    : [`an existing backup storage location wasn't specified at backup creation time and the server default '${location}' doesn't exist. Please address this issue (see \`velero backup-location -h\` for options) and create a new backup. Error: BackupStorageLocation.velero.io "${location}" not found`]
}

/** Whether a container is Velero's server, whose log is about the backups, restores and schedules of its cluster. */
export const isVeleroServer = (container: string, image: string) => container === "velero" && image.startsWith("velero/velero:")

/**
 * One of the server's logfmt lines, about a schedule, a restore, or one of
 * the latest backups or those with errors: what an object's errors were is said here only.
 */
export function veleroLogLine(objects: K8sObject[], r: Rng, at: string): string {
  const line = (level: string, msg: string, o: K8sObject | undefined, source: string, more = "") =>
    `time="${at}" level=${level} msg=${JSON.stringify(msg)}${o ? ` ${o.kind.toLowerCase()}=${o.metadata.namespace}/${o.metadata.name}` : ""}${more} logSource="${source}"`
  const mine = objects.filter((o) => isVelero(o) && o.status?.phase)
  const newest = (kind: string) => mine.filter((o) => o.kind === kind && o.status?.startTimestamp).sort((a, b) => b.status!.startTimestamp.localeCompare(a.status!.startTimestamp))
  const schedules = mine.filter((o) => o.kind === "Schedule" && !o.spec.paused)
  if (r.next() < 0.1) return line("info", "BackupStorageLocation is valid, marking as available", undefined, "pkg/controller/backup_storage_location_controller.go:128", ' backup-storage-location=velero/default controller=backup-storage-location')
  if (schedules.length && r.next() < 0.1) return line("info", "Schedule is due, going to submit backup.", r.pick(schedules), "pkg/controller/schedule_controller.go:255")
  const latest = [...newest("Backup").filter((b, i) => i < 3 || b.status!.errors), ...newest("Restore").slice(0, 2)]
  if (!latest.length) return line("info", "Starting controllers", undefined, "pkg/cmd/server/server.go:580")
  const about = r.pick(latest)
  const verb = about.kind === "Backup" ? "backup" : "restore"
  if (about.status!.errors && r.next() < 0.25) {
    return verb === "backup"
      ? line("error", "Error backing up item", about, "pkg/backup/backup.go:785", ` error="error executing custom action: failed to get VolumeSnapshotClass for StorageClass gp2: no VolumeSnapshotClass found" name=data-ledger-${r.int(0, 1)} resource=persistentvolumeclaims`)
      : line("error", "error patching Service: spec.clusterIPs[0]: Invalid value: field is immutable", about, "pkg/restore/restore.go:1642", " name=storefront-web namespace=storefront")
  }
  if (about.status!.warnings && r.next() < 0.15) return line("warning", verb === "backup" ? "Volume storefront-tmp in pod storefront/storefront-web is an emptyDir volume, skipping" : "the restored object already exists and differs from the backup", about, verb === "backup" ? "pkg/podvolume/backupper.go:310" : "pkg/restore/restore.go:1588")
  const kind = r.pick(["deployments.apps", "configmaps", "services", "persistentvolumeclaims", "secrets", "pods"])
  return verb === "backup"
    ? line("info", r.pick(["Processing item", "Backing up item", "Skipping item because it's already been backed up."]), about, "pkg/backup/item_backupper.go:205", ` resource=${kind} progress=`)
    : line("info", `Attempting to restore ${kind}`, about, "pkg/restore/restore.go:1513")
}
