// Longhorn on the edge cluster: k3s in a shop's back room, whose claims are
// kept on its two nodes' own disks. A few things are off so the UI has
// something to show: the storefront's cache asks for three replicas where
// there are only two nodes, so it is degraded; one backup failed; the second
// backup target doesn't answer; and a volume was kept after its claim went.
//
// Replicas aren't made up: the small scheduler below puts each on a node of
// its own, and the fake server runs it again when a volume or a node changes.

import type { K8sObject } from "../../types"
import { makePvc, meta, ownerRef, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng, uid, type Rng } from "../rand"
import type { ClusterSeed } from "./fleet"

export const LONGHORN_NS = "longhorn-system"
export const LONGHORN_CLASS = "longhorn"
export const LONGHORN_DRIVER = "driver.longhorn.io"
const API = "longhorn.io/v1beta2"
const IMAGE = "docker.io/longhornio/longhorn-engine:v1.13.1"
const GI = 2 ** 30
const DISK_BYTES = 160 * GI
/** The host of the target that doesn't answer. */
const SILENT_HOST = "10.60.0.9"

export const isLonghorn = (o: K8sObject) => o.apiVersion.startsWith("longhorn.io/")
export const hasLonghorn = (c: ClusterSeed) => c.namespaces.some((n) => n.name === LONGHORN_NS)
const ofKind = (objs: K8sObject[], kind: string) => objs.filter((o) => o.kind === kind && isLonghorn(o))
const at = (ms = 0) => ago(ms)
const cond = (type: string, status: "True" | "False", reason = "", message = "", ageMs = DAY) => ({ type, status, reason, message, lastProbeTime: "", lastTransitionTime: at(ageMs) })

const bytesOf = (size: string): number => {
  const m = /^(\d+)([KMGT]i)?$/.exec(size)
  return m ? Number(m[1]) * 1024 ** ["", "Ki", "Mi", "Gi", "Ti"].indexOf(m[2] ?? "") : 10 * GI
}

// ---------------------------------------------------------------- the webhook

/** What Longhorn's webhook turns away. */
export function longhornDenial(o: K8sObject, objs: K8sObject[]): string | undefined {
  if (!isLonghorn(o)) return undefined
  const denied = (why: string, hook = "validator") => `admission webhook "${hook}.longhorn.io" denied the request: ${why}`
  const { spec } = o
  const name = o.metadata.name
  switch (o.kind) {
    case "Volume": {
      const n = Number(spec?.numberOfReplicas)
      return n >= 1 && n <= 20 ? undefined : denied(`spec.numberOfReplicas: replica count value ${n} must between 1 to 20`)
    }
    case "Node":
      return spec?.evictionRequested && spec.allowScheduling
        ? denied(`need to disable scheduling on node ${name} for node eviction, or cancel eviction to enable scheduling on this node`)
        : undefined
    case "Backup":
      return ofKind(objs, "Snapshot").some((s) => s.metadata.name === spec?.snapshotName) || ofKind(objs, "Backup").some((b) => b.metadata.name === name)
        ? undefined
        : denied(`failed to get the snapshot ${spec?.snapshotName}: snapshot.longhorn.io "${spec?.snapshotName}" not found`, "mutator")
    case "BackupTarget": {
      const scheme = /^([a-z0-9]*):\/\//.exec(spec?.backupTargetURL ?? "")?.[1]
      const same = spec?.backupTargetURL && ofKind(objs, "BackupTarget").find((t) => t.metadata.name !== name && t.spec.backupTargetURL === spec.backupTargetURL)
      if (same) return denied(`url ${spec.backupTargetURL} is the same to backup target ${same.metadata.name}`)
      return !spec?.backupTargetURL || ["s3", "nfs", "cifs", "azblob"].includes(scheme ?? "") ? undefined : denied(`url ${spec.backupTargetURL} with the unsupported protocol ${scheme ?? ""}`)
    }
    case "RecurringJob": {
      const fields = String(spec?.cron ?? "").trim().split(/\s+/).length
      return fields === 5 ? undefined : denied(`invalid cron format(${spec?.cron}): Expected exactly 5 fields, found ${fields}: ${spec?.cron}`)
    }
  }
  return undefined
}

// ---------------------------------------------------------------- the controllers

const replicasOf = (objs: K8sObject[], volume: K8sObject) => ofKind(objs, "Replica").filter((r) => r.spec.volumeName === volume.metadata.name)
const engineOf = (objs: K8sObject[], volume: K8sObject) => ofKind(objs, "Engine").find((e) => e.spec.volumeName === volume.metadata.name)
const managerPod = (objs: K8sObject[], node: string) => objs.find((o) => o.kind === "Pod" && o.metadata.namespace === LONGHORN_NS && o.metadata.labels?.app === "instance-manager" && o.spec.nodeName === node)?.metadata.name ?? ""

function makeReplica(ctx: BuildCtx, volume: K8sObject, ageMs: number): K8sObject {
  const name = volume.metadata.name
  const hex = () => uid(ctx.r).slice(0, 8)
  return {
    apiVersion: API,
    kind: "Replica",
    metadata: meta(ctx, `${name}-r-${hex()}`, LONGHORN_NS, ageMs, { labels: { longhornvolume: name }, ownerReferences: [ownerRef(volume)] }),
    spec: { active: true, dataEngine: "v1", dataDirectoryName: `${name}-${hex()}`, desireState: "stopped", diskID: "", diskPath: "", engineName: `${name}-e-0`, evictionRequested: false, failedAt: "", healthyAt: "", lastHealthyAt: "", image: IMAGE, nodeID: "", volumeName: name, volumeSize: volume.spec.size },
    status: { currentState: "stopped", currentImage: "", instanceManagerName: "", started: false, conditions: [] },
  }
}

/**
 * A volume's replicas, as many as it asks for: each on a node of its own that
 * takes them, those left over with none. Then what its engine and the volume
 * say of them. Returns the replicas to add and to drop.
 */
export function settleVolume(ctx: BuildCtx, volume: K8sObject, objs: K8sObject[], ageMs = 0): { add: K8sObject[]; remove: K8sObject[] } {
  const engine = engineOf(objs, volume)
  const want = Number(volume.spec.numberOfReplicas)
  // One nowhere goes before a good one.
  const has = replicasOf(objs, volume).sort((a, b) => Number(!a.spec.nodeID) - Number(!b.spec.nodeID))
  const kept = has.slice(0, want)
  const add = Array.from({ length: want - kept.length }, () => makeReplica(ctx, volume, ageMs))
  const all = [...kept, ...add]
  const attached = volume.status.state === "attached"
  for (const r of all.filter((x) => !x.spec.nodeID)) {
    const node = ofKind(objs, "Node").find((n) => n.spec.allowScheduling && !all.some((x) => x.spec.nodeID === n.metadata.name))
    if (!node) continue
    const [disk, state] = Object.entries(node.status.diskStatus as Record<string, { diskPath: string; diskUUID: string }>)[0]
    Object.assign(r.spec, { nodeID: node.metadata.name, diskID: state.diskUUID, diskPath: state.diskPath, healthyAt: at(ageMs) })
    r.metadata.labels = { ...r.metadata.labels, longhornnode: node.metadata.name, longhorndiskuuid: state.diskUUID }
    void disk
  }
  for (const r of all) {
    const runs = attached && !!r.spec.nodeID
    r.spec.desireState = runs ? "running" : "stopped"
    if (runs) r.spec.lastHealthyAt = at()
    Object.assign(r.status, { currentState: runs ? "running" : "stopped", started: runs, currentImage: runs ? IMAGE : "", instanceManagerName: runs ? managerPod(objs, r.spec.nodeID) : "" })
  }
  const nowhere = all.filter((r) => !r.spec.nodeID)
  const robustness = !attached ? "unknown" : nowhere.length === all.length ? "faulted" : nowhere.length ? "degraded" : "healthy"
  if (engine) engine.status.replicaModeMap = attached ? Object.fromEntries(all.filter((r) => r.spec.nodeID).map((r) => [r.metadata.name, "RW"])) : {}
  if (robustness === "degraded" && volume.status.robustness !== "degraded") volume.status.lastDegradedAt = at(Math.min(ageMs, 3 * HOUR))
  if (robustness === "healthy") volume.status.lastDegradedAt = ""
  volume.status.robustness = robustness
  volume.status.conditions = [
    cond("WaitForBackingImage", "False"),
    cond("TooManySnapshots", "False"),
    nowhere.length ? cond("Scheduled", "False", "ReplicaSchedulingFailure", "replica scheduling failed", 0) : cond("Scheduled", "True"),
    cond("Restore", "False"),
  ]
  return { add, remove: has.slice(want) }
}

/** What each node's disk says of the replicas on it. */
export function settleNodes(objs: K8sObject[]): K8sObject[] {
  return ofKind(objs, "Node").filter((node) => {
    const on = ofKind(objs, "Replica").filter((r) => r.spec.nodeID === node.metadata.name)
    const disk = Object.values(node.status.diskStatus as Record<string, Record<string, unknown>>)[0]
    const scheduledReplica = Object.fromEntries(on.map((r) => [r.metadata.name, Number(r.spec.volumeSize)]))
    if (JSON.stringify(scheduledReplica) === JSON.stringify(disk.scheduledReplica)) return false
    const sizes = on.reduce((n, r) => n + Number(r.spec.volumeSize), 0)
    Object.assign(disk, { scheduledReplica, storageScheduled: sizes, storageAvailable: Math.max(0, DISK_BYTES - 21 * GI - Math.round(sizes * 0.45)) })
    return true
  })
}

/** What looking in a target finds. */
export function checkTarget(target: K8sObject) {
  const url = String(target.spec.backupTargetURL ?? "")
  const available = !!url && !url.includes(SILENT_HOST)
  target.status = {
    ownerID: "",
    available,
    lastSyncedAt: available ? at() : (target.status?.lastSyncedAt ?? null),
    conditions: [
      available || !url
        ? cond("Unavailable", "False")
        : cond("Unavailable", "True", "Unavailable", `failed to list backup volumes in ${url}: cannot mount using NFSv4: mount.nfs4: Connection timed out`, 0),
    ],
  }
}

/** The Longhorn volume behind a claim, with its engine. Its replicas are `settleVolume`'s. */
export function makeVolume(ctx: BuildCtx, pvc: K8sObject, name: string, opts: { replicas: number; node?: string; ageMs: number; pods: K8sObject[]; fill?: number }): K8sObject[] {
  const size = bytesOf(pvc.spec.resources.requests.storage)
  const node = opts.node ?? ""
  const volume: K8sObject = {
    apiVersion: API,
    kind: "Volume",
    metadata: meta(ctx, name, LONGHORN_NS, opts.ageMs, { labels: { longhornvolume: name, "backup-target": "default", "recurring-job-group.longhorn.io/default": "enabled" } }),
    spec: { accessMode: "rwo", backupTargetName: "default", dataEngine: "v1", dataLocality: "disabled", encrypted: false, frontend: "blockdev", image: IMAGE, nodeID: node, numberOfReplicas: opts.replicas, size: String(size), snapshotMaxCount: 250, staleReplicaTimeout: 2880, diskSelector: [], nodeSelector: [] },
    status: {
      state: node ? "attached" : "detached",
      robustness: "unknown",
      actualSize: Math.round(size * (opts.fill ?? 0.02)),
      currentNodeID: node,
      currentImage: IMAGE,
      lastBackup: "",
      lastBackupAt: "",
      lastDegradedAt: "",
      switchoverState: "",
      kubernetesStatus: {
        namespace: pvc.metadata.namespace,
        pvcName: pvc.metadata.name,
        pvName: name,
        pvStatus: "Bound",
        lastPVCRefAt: "",
        lastPodRefAt: "",
        workloadsStatus: opts.pods.map((p) => ({ podName: p.metadata.name, podStatus: p.status?.phase, workloadName: p.metadata.ownerReferences?.[0]?.name ?? "", workloadType: p.metadata.ownerReferences?.[0]?.kind ?? "" })),
      },
    },
  }
  const engine: K8sObject = {
    apiVersion: API,
    kind: "Engine",
    metadata: meta(ctx, `${name}-e-0`, LONGHORN_NS, opts.ageMs, { labels: { longhornvolume: name, ...(node ? { longhornnode: node } : {}) }, ownerReferences: [ownerRef(volume)] }),
    spec: { active: true, dataEngine: "v1", desireState: node ? "running" : "stopped", image: IMAGE, nodeID: node, volumeName: name, volumeSize: String(size) },
    status: { currentState: node ? "running" : "stopped", currentSize: String(size), currentImage: node ? IMAGE : "", endpoint: node ? `/dev/longhorn/${name}` : "", instanceManagerName: "", isExpanding: false, replicaModeMap: {}, rebuildStatus: {} },
  }
  return [volume, engine]
}

/** A snapshot, taken `ageMs` ago; without it, one just asked for. */
function makeSnapshot(ctx: BuildCtx, volume: K8sObject, name: string, ageMs: number, size: number, job?: string): K8sObject {
  const snapshot: K8sObject = {
    apiVersion: API,
    kind: "Snapshot",
    metadata: meta(ctx, name, LONGHORN_NS, ageMs, { labels: { longhornvolume: volume.metadata.name }, ownerReferences: [ownerRef(volume)] }),
    spec: { volume: volume.metadata.name, createSnapshot: true, labels: job ? { RecurringJob: job } : null },
  }
  takeSnapshot(snapshot, volume, ageMs, size)
  return snapshot
}

export function takeSnapshot(snapshot: K8sObject, volume: K8sObject, ageMs = 0, size = 24 * 2 ** 20) {
  snapshot.metadata.labels = { ...snapshot.metadata.labels, longhornvolume: volume.metadata.name }
  snapshot.metadata.ownerReferences = [ownerRef(volume)]
  snapshot.status = { readyToUse: true, creationTime: at(ageMs), requestedTime: at(ageMs), size, restoreSize: Number(volume.spec.size), userCreated: true, markRemoved: false, parent: "", children: { "volume-head": true }, checksum: "", labels: snapshot.spec.labels ?? {} }
}

/** What its webhook fills in on a Backup, from the snapshot it is of. */
export function claimBackup(backup: K8sObject, volume: K8sObject, holder: K8sObject | undefined) {
  backup.metadata.labels = { ...backup.metadata.labels, "backup-volume": volume.metadata.name, "backup-target": volume.spec.backupTargetName }
  if (holder) backup.metadata.ownerReferences = [ownerRef(holder)]
  backup.spec = { backupMode: "incremental", backupBlockSize: "2097152", ...backup.spec }
}

/** A backup that ended, `ageMs` ago. */
export function finishBackup(backup: K8sObject, volume: K8sObject, snapshot: K8sObject, url: string, ageMs = 0, error = "") {
  const size = Math.round(volume.status.actualSize / 2 ** 21) * 2 ** 21
  backup.status = {
    state: error ? "Error" : "Completed",
    error,
    progress: error ? 38 : 100,
    volumeName: volume.metadata.name,
    volumeSize: volume.spec.size,
    backupTargetName: volume.spec.backupTargetName,
    snapshotName: snapshot.metadata.name,
    snapshotCreatedAt: snapshot.status.creationTime,
    labels: snapshot.status.labels ?? {},
    lastSyncedAt: at(ageMs),
    ...(error ? {} : { size: String(size), newlyUploadDataSize: String(snapshot.status.size), backupCreatedAt: at(ageMs), url: `${url}?backup=${backup.metadata.name}&volume=${volume.metadata.name}` }),
  }
}

export function makeBackupVolume(ctx: BuildCtx, volume: K8sObject, target: K8sObject, ageMs: number): K8sObject {
  return {
    apiVersion: API,
    kind: "BackupVolume",
    metadata: meta(ctx, `${volume.metadata.name}-${uid(ctx.r).slice(0, 8)}`, LONGHORN_NS, ageMs, { labels: { "backup-volume": volume.metadata.name, "backup-target": target.metadata.name }, ownerReferences: [ownerRef(target)] }),
    spec: { volumeName: volume.metadata.name, backupTargetName: target.metadata.name },
    status: { createdAt: at(ageMs), size: volume.spec.size, storageClassName: LONGHORN_CLASS, dataStored: "0", lastBackupName: "", lastBackupAt: "", lastSyncedAt: at() },
  }
}

/** The newest completed backup is the one the volume, and what holds its backups, name as the last. */
export function noteBackups(volume: K8sObject, holder: K8sObject, objs: K8sObject[]) {
  const done = ofKind(objs, "Backup").filter((b) => b.status?.state === "Completed" && b.status.volumeName === volume.metadata.name)
  const last = done.sort((a, b) => String(a.status.backupCreatedAt).localeCompare(String(b.status.backupCreatedAt))).pop()
  const [name, when] = [last?.metadata.name ?? "", last?.status.backupCreatedAt ?? ""]
  Object.assign(volume.status, { lastBackup: name, lastBackupAt: when })
  Object.assign(holder.status, { lastBackupName: name, lastBackupAt: when, dataStored: last ? String(Math.round(Number(last.status.size) * 1.1)) : "0", lastSyncedAt: at() })
}

/** Mounts a claim in a pod, which the seed's workloads leave out. */
export function mountClaim(pod: K8sObject, claim: string) {
  pod.spec.volumes = [...(pod.spec.volumes ?? []), { name: "data", persistentVolumeClaim: { claimName: claim } }]
  const [first, ...rest] = pod.spec.containers
  pod.spec.containers = [{ ...first, volumeMounts: [...(first.volumeMounts ?? []), { name: "data", mountPath: "/data" }] }, ...rest]
}

/** The PersistentVolume of one of its volumes says so. */
export function claimVolume(pv: K8sObject) {
  pv.spec.csi = { driver: LONGHORN_DRIVER, volumeHandle: pv.metadata.name, fsType: "ext4", volumeAttributes: { numberOfReplicas: "2", staleReplicaTimeout: "2880" } }
}

/** A line of a longhorn-manager's log: logfmt, saying which controller writes. */
export function longhornLogLine(objects: K8sObject[], r: Rng, when: string): string {
  const o = objects.length ? r.pick(objects) : undefined
  const line = (level: string, msg: string, controller: string, rest = "") => `time="${when}" level=${level} msg="${msg}" func="controller.(*${controller})" controller=${controller} ${rest}`.trim()
  if (o?.kind === "BackupTarget") {
    const url = String(o.spec.backupTargetURL)
    return o.status?.available
      ? line("info", `Synced backup target ${o.metadata.name}`, "longhorn-backup-target", `cred=${o.spec.credentialSecret} name=${o.metadata.name} url="${url}"`)
      : line("error", `Failed to get info from backup store: ${o.status?.conditions?.[0]?.message}`, "longhorn-backup-target", `cred= name=${o.metadata.name} url="${url}"`)
  }
  if (o?.kind === "Volume") {
    return o.status?.robustness === "degraded"
      ? line("warning", "Failed to schedule replica: no node has room for one more", "longhorn-volume", `volume=${o.metadata.name}`)
      : line("info", `Volume ${o.metadata.name} is ${o.status?.robustness}`, "longhorn-volume", `volume=${o.metadata.name}`)
  }
  return line("info", "Node storage is monitored", "longhorn-node")
}

// ---------------------------------------------------------------- the seed

export function longhornObjects(c: ClusterSeed, shared: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!hasLonghorn(c)) return []
  // On its own random stream, so the draws it takes don't reshuffle the cluster.
  const ctx = { ...shared, r: rng(`${c.name}/longhorn`) }
  const age = 40 * DAY
  const out: K8sObject[] = []
  const obj = (kind: string, name: string, ageMs: number, spec: Record<string, unknown>, status?: Record<string, unknown>, extra = {}): K8sObject => {
    const o: K8sObject = { apiVersion: API, kind, metadata: meta(ctx, name, LONGHORN_NS, ageMs, extra), spec, ...(status ? { status } : {}) }
    out.push(o)
    return o
  }
  const here = () => [...objs, ...out]

  for (const name of ctx.nodes) {
    const disk = `default-disk-${uid(ctx.r).slice(0, 8)}${uid(ctx.r).slice(0, 8)}`
    obj(
      "Node",
      name,
      age,
      { name, allowScheduling: true, evictionRequested: false, tags: [], disks: { [disk]: { allowScheduling: true, diskType: "filesystem", evictionRequested: false, path: "/var/lib/longhorn/", storageReserved: 16 * GI, tags: [] } } },
      {
        autoEvicting: false,
        region: "",
        zone: "",
        conditions: [cond("Ready", "True", "", `Node ${name} is ready`, age), cond("Schedulable", "True", "", "", age), cond("RequiredPackages", "True", "", "", age), cond("MountPropagation", "True", "", "", age)],
        diskStatus: {
          [disk]: {
            conditions: [cond("Ready", "True", "", `Disk ${disk}(/var/lib/longhorn/) on node ${name} is ready`, age), cond("Schedulable", "True", "", `Disk ${disk}(/var/lib/longhorn/) on node ${name} is schedulable`, age)],
            diskName: disk, diskPath: "/var/lib/longhorn/", diskType: "filesystem", filesystemType: "ext2/ext3", diskUUID: uid(ctx.r), scheduledReplica: {}, storageAvailable: DISK_BYTES - 21 * GI, storageMaximum: DISK_BYTES, storageScheduled: 0,
          },
        },
      },
    )
  }

  const target = obj("BackupTarget", "default", age, { backupTargetURL: "s3://acme-edge-backups@ap-south-1/mumbai", credentialSecret: "longhorn-backup-s3", pollInterval: "5m0s", syncRequestedAt: at(3 * MIN) })
  const offsite = obj("BackupTarget", "head-office", 5 * DAY, { backupTargetURL: `nfs://${SILENT_HOST}:/volume1/edge-mumbai`, credentialSecret: "", pollInterval: "5m0s", syncRequestedAt: at(3 * MIN) })
  for (const t of [target, offsite]) checkTarget(t)

  const jobSpec = (name: string, task: string, cron: string, retain: number) => ({ name, task, cron, retain, groups: ["default"], concurrency: 2, retentionPolicy: "count-based", retainAge: "0s", labels: {}, parameters: {} })
  const nightly = obj("RecurringJob", "nightly-backup", age, jobSpec("nightly-backup", "backup", "0 2 * * *", 7), { ownerID: "", executionCount: 40 })
  obj("RecurringJob", "weekly-trim", 20 * DAY, jobSpec("weekly-trim", "filesystem-trim", "30 3 * * 0", 0), { ownerID: "", executionCount: 3 })
  const cron: K8sObject = {
    apiVersion: "batch/v1",
    kind: "CronJob",
    metadata: meta(ctx, "nightly-backup", LONGHORN_NS, age, { labels: { "recurring-job.longhorn.io": "nightly-backup" }, ownerReferences: [ownerRef(nightly)] }),
    spec: { schedule: "0 2 * * *", concurrencyPolicy: "Forbid", suspend: false, jobTemplate: { spec: { template: { spec: { restartPolicy: "OnFailure", containers: [{ name: "nightly-backup", image: "longhornio/longhorn-manager:v1.13.1" }] } } } } },
    status: { lastScheduleTime: at(9 * HOUR), lastSuccessfulTime: at(9 * HOUR - MIN) },
  }
  out.push(cron)
  out.push({
    apiVersion: "batch/v1",
    kind: "Job",
    metadata: meta(ctx, `nightly-backup-${ctx.r.int(29_000_000, 29_999_999)}`, LONGHORN_NS, 9 * HOUR, { labels: { "recurring-job.longhorn.io": "nightly-backup" }, ownerReferences: [ownerRef(cron)] }),
    spec: { completions: 1, parallelism: 1, template: cron.spec.jobTemplate.spec.template },
    status: { succeeded: 1, startTime: at(9 * HOUR), completionTime: at(9 * HOUR - MIN), conditions: [{ type: "Complete", status: "True", lastTransitionTime: at(9 * HOUR - MIN) }] },
  })

  // Every claim of the cluster is of its class.
  const claims = objs.filter((o) => o.kind === "PersistentVolumeClaim" && o.spec.storageClassName === LONGHORN_CLASS && o.spec.volumeName)
  const volumes: K8sObject[] = []
  for (const pvc of claims) {
    const pv = objs.find((o) => o.kind === "PersistentVolume" && o.metadata.name === pvc.spec.volumeName)
    if (pv) claimVolume(pv)
    const pod = objs.find((o) => o.kind === "Pod" && o.metadata.namespace === pvc.metadata.namespace && pvc.metadata.name.endsWith(o.metadata.name))
    if (pod) mountClaim(pod, pvc.metadata.name)
    const cache = pvc.metadata.namespace === "storefront"
    const made = makeVolume(ctx, pvc, pvc.spec.volumeName, { replicas: cache ? 3 : 2, node: pod?.spec.nodeName, ageMs: Date.now() - Date.parse(pvc.metadata.creationTimestamp!), pods: pod ? [pod] : [], fill: 0.2 + 0.3 * ctx.r.next() })
    out.push(...made)
    volumes.push(made[0])
  }

  // Kept when its claim was deleted: its class says Retain.
  const gone = makePvc(ctx, "storefront", "till-journal", "5Gi", {}, 30 * DAY, true)
  gone.pv!.status = { phase: "Released" }
  gone.pv!.spec.persistentVolumeReclaimPolicy = "Retain"
  claimVolume(gone.pv!)
  const [journal, journalEngine] = makeVolume(ctx, gone.pvc, gone.pv!.metadata.name, { replicas: 2, ageMs: 30 * DAY, pods: [], fill: 0.31 })
  Object.assign(journal.status.kubernetesStatus, { pvStatus: "Released", lastPVCRefAt: at(6 * DAY), lastPodRefAt: at(6 * DAY) })
  out.push(gone.pv!, journal, journalEngine)

  for (const v of [...volumes, journal]) {
    const engine = engineOf(out, v)!
    if (v.status.currentNodeID) engine.status.instanceManagerName = managerPod(objs, v.status.currentNodeID)
    out.push(...settleVolume(ctx, v, here(), Date.now() - Date.parse(v.metadata.creationTimestamp!)).add)
  }
  settleNodes(here())

  // Three nights of backups, the last of one volume's failing; Alertmanager's joined no group, so it has none.
  volumes.forEach((v, i) => {
    if (v.status.kubernetesStatus.pvcName.includes("alertmanager")) {
      delete v.metadata.labels!["recurring-job-group.longhorn.io/default"]
      return
    }
    const holder = makeBackupVolume(ctx, v, target, 30 * DAY)
    out.push(holder)
    for (const night of [2, 1, 0]) {
      const when = 9 * HOUR + night * DAY - i * MIN
      const snapshot = makeSnapshot(ctx, v, `snapshot-${uid(ctx.r)}`, when, ctx.r.int(20, 400) * 2 ** 20, "nightly-backup")
      const backup: K8sObject = { apiVersion: API, kind: "Backup", metadata: meta(ctx, `backup-${uid(ctx.r).slice(0, 8)}${uid(ctx.r).slice(0, 8)}`, LONGHORN_NS, when - MIN), spec: { snapshotName: snapshot.metadata.name, labels: snapshot.spec.labels } }
      claimBackup(backup, v, holder)
      finishBackup(backup, v, snapshot, target.spec.backupTargetURL, when - 2 * MIN, night === 1 && i === 0 ? "failed to upload block: RequestTimeout: Your socket connection to the server was not read from or written to within the timeout period" : "")
      out.push(snapshot, backup)
    }
    noteBackups(v, holder, out)
  })
  return out
}
