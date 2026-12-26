// Velero on production and staging: nightly backups of everything and more
// frequent ones of payments, kept in each cluster's folder of the platform's
// bucket. On prod-us last night's nightly missed two volumes; on staging one
// location's bucket is gone, so the backup sent there never ran, and the
// search team's schedule is paused.

import { parseApiVersion } from "@/lib/k8s"
import type { K8sObject } from "../../types"
import { meta, type BuildCtx } from "../objects"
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
  return fields.length === 5 ? undefined : `invalid schedule: expected exactly 5 fields, found ${fields.length}: [${fields.join(" ")}]`
}

export function veleroObjects(c: ClusterSeed, ctx: BuildCtx): K8sObject[] {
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
    const full = backupSpec(spec, "default")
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

  const prod = c.spec.environment === "production"
  schedule("nightly", "0 1 * * *", DAY, HOUR, 0, prod ? 14 : 5, { excludedNamespaces: ["kube-system", VELERO_NS], ttl: prod ? "720h" : "168h" }, {
    items: prod ? 1_480 : 910, snapshots: prod ? 9 : 4, failedLast: aws,
  })

  if (prod) {
    const taken = schedule("payments", "0 */6 * * *", 6 * HOUR, 0, 0, 12, { includedNamespaces: ["payments"], ttl: "72h" }, { items: 142, snapshots: 3 })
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
  add(
    "Restore", "storefront-rollback", 2 * DAY + HOUR,
    { backupName: upgrade.metadata.name, existingResourcePolicy: "update", hooks: {}, itemOperationTimeout: "4h0m0s" },
    finished("Restore", Date.now() - 2 * DAY - HOUR, 37_000, 118, { errors: 1, warnings: 4 }),
  )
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
