// CloudNativePG: the operator runs in cnpg-system and each team's Postgres
// clusters live next to their apps, built the way the operator builds them
// (instance pods and PVCs owned by the Cluster, -rw/-ro/-r services, the app
// secret). A few things are off so the UI has something to show: staging's
// payments-db can't archive WALs to its bucket so its backups fail, a prod-us
// replica can't be scheduled, and a staging database waits on a role nobody
// created.

import { parseApiVersion } from "@/lib/k8s"
import type { K8sObject } from "../../types"
import {
  isPodReady,
  makeDeploymentChain,
  makePod,
  makePvc,
  meta,
  ownerRef,
  type BuildCtx,
  type PodState,
} from "../objects"
import { ago, DAY, HOUR, MIN } from "../rand"
import { shortName, type ClusterSeed } from "./fleet"

export const CNPG_GROUP = "postgresql.cnpg.io"
const API = `${CNPG_GROUP}/v1`
export const PG_IMAGE = "ghcr.io/cloudnative-pg/postgresql"
const PGBOUNCER_IMAGE = "ghcr.io/cloudnative-pg/pgbouncer:1.24.1"

export const isCnpg = (o: K8sObject) => parseApiVersion(o.apiVersion).group === CNPG_GROUP

// ------------------------------------------------------------------ seeds

interface RoleSeed {
  name: string
  comment?: string
  login?: boolean
  inRoles?: string[]
  connectionLimit?: number
  ensure?: "present" | "absent"
  /** The operator can't reconcile it: this is why. */
  error?: string
}

interface DatabaseSeed {
  name: string
  owner: string
  /** Not applied: the operator's message. */
  error?: string
}

interface PgSeed {
  name: string
  namespace: string
  team: string
  instances: number
  version: string
  storage: string
  walStorage?: string
  cpu: string
  memory: string
  /** Continuous archiving and daily backups; `failing` can't write to the bucket. */
  backups?: "ok" | "failing"
  /** A backup is running right now. */
  backupRunning?: boolean
  /** A PgBouncer pooler in front of the primary. */
  pooler?: boolean
  /** The last replica can't be scheduled. */
  pendingReplica?: boolean
  roles: RoleSeed[]
  databases: DatabaseSeed[]
  parameters?: Record<string, string>
}

const paymentsRoles = (env: string): RoleSeed[] => [
  { name: "ledger", comment: "Ledger service (payments-worker)", login: true, connectionLimit: 50 },
  { name: "payments_migrator", comment: "Schema migrations, run from CI", login: true, inRoles: ["pg_read_all_data", "pg_write_all_data"] },
  ...(env === "production" ? [{ name: "analytics_ro", comment: "Nightly warehouse sync", login: true, inRoles: ["pg_read_all_data"], connectionLimit: 10 }] : []),
  { name: "legacy_reports", comment: "Retired with the old reporting job", ensure: "absent" as const },
]

const payments = (env: string, opts: Partial<PgSeed> & Pick<PgSeed, "instances" | "storage" | "cpu" | "memory">): PgSeed => ({
  name: "payments-db",
  namespace: "payments",
  team: "team-payments",
  version: "17.6",
  roles: paymentsRoles(env),
  databases: [
    { name: "payments", owner: "payments" },
    { name: "ledger", owner: "ledger" },
  ],
  parameters: { max_connections: "300", shared_buffers: "2GB", work_mem: "16MB", "pg_stat_statements.max": "10000" },
  ...opts,
})

const storefront = (opts: Partial<PgSeed> & Pick<PgSeed, "instances" | "storage" | "cpu" | "memory">): PgSeed => ({
  name: "storefront-db",
  namespace: "storefront",
  team: "team-storefront",
  version: "17.6",
  roles: [{ name: "search_sync", comment: "Feeds the search index", login: true, inRoles: ["pg_read_all_data"] }],
  databases: [
    { name: "storefront", owner: "storefront" },
    { name: "sessions", owner: "storefront" },
  ],
  parameters: { max_connections: "200", shared_buffers: "1GB" },
  ...opts,
})

/** Postgres clusters per fleet cluster. */
const POSTGRES: Record<string, PgSeed[]> = {
  "prod-eu-west-1": [
    payments("production", { instances: 3, storage: "100Gi", walStorage: "20Gi", cpu: "2", memory: "8Gi", backups: "ok", pooler: true }),
    storefront({ instances: 3, storage: "50Gi", cpu: "1", memory: "4Gi", backups: "ok", backupRunning: true }),
  ],
  "prod-us-east-1": [
    payments("production", { instances: 3, storage: "100Gi", walStorage: "20Gi", cpu: "2", memory: "8Gi", backups: "ok", pooler: true, pendingReplica: true }),
    storefront({ instances: 2, storage: "50Gi", cpu: "1", memory: "4Gi", backups: "ok" }),
  ],
  "staging-eu-west-1": [
    // Staging tries Postgres 18 ahead of production.
    payments("staging", { instances: 2, storage: "20Gi", cpu: "500m", memory: "2Gi", version: "18.0", backups: "failing" }),
    storefront({
      instances: 1,
      storage: "10Gi",
      cpu: "250m",
      memory: "1Gi",
      roles: [{ name: "search_sync", comment: "Feeds the search index", login: true, inRoles: ["pg_read_all_data"], error: 'secret "storefront-db-search-sync" not found' }],
      databases: [
        { name: "storefront", owner: "storefront" },
        { name: "catalog", owner: "catalog_rw", error: 'while creating database "catalog": ERROR: role "catalog_rw" does not exist (SQLSTATE 42704)' },
      ],
    }),
  ],
  "dev-kind": [payments("development", { instances: 1, storage: "5Gi", cpu: "250m", memory: "512Mi", roles: [], parameters: { max_connections: "100" } })],
}

// ------------------------------------------------------------------ instances

/** The pod template of instance `n` (1-based), the way the operator labels it. */
export function instanceTemplate(cluster: K8sObject, n: number, role: "primary" | "replica") {
  const name = cluster.metadata.name
  const instance = `${name}-${n}`
  return {
    metadata: {
      labels: {
        "cnpg.io/cluster": name,
        "cnpg.io/instanceName": instance,
        "cnpg.io/instanceRole": role,
        "cnpg.io/podRole": "instance",
        role,
      },
    },
    spec: {
      containers: [
        {
          name: "postgres",
          image: cluster.spec.imageName,
          ports: [
            { name: "postgresql", containerPort: 5432, protocol: "TCP" },
            { name: "metrics", containerPort: 9187, protocol: "TCP" },
            { name: "status", containerPort: 8000, protocol: "TCP" },
          ],
          resources: structuredClone(cluster.spec.resources ?? {}),
        },
      ],
      hostname: instance,
      subdomain: `${name}-any`,
      serviceAccountName: name,
    },
  }
}

/** The instance's data volume (and WAL volume), owned by the Cluster. */
export function instanceVolumes(ctx: BuildCtx, cluster: K8sObject, n: number, ageMs: number, bound: boolean): K8sObject[] {
  const name = cluster.metadata.name
  const out: K8sObject[] = []
  const add = (suffix: string, size: string, role: string) => {
    const { pvc, pv } = makePvc(ctx, cluster.metadata.namespace!, `${name}-${n}${suffix}`, size, { "cnpg.io/cluster": name, "cnpg.io/instanceName": `${name}-${n}`, "cnpg.io/pvcRole": role }, ageMs, bound)
    pvc.metadata.ownerReferences = [ownerRef(cluster)]
    out.push(pvc, ...(pv ? [pv] : []))
  }
  add("", cluster.spec.storage.size, "PG_DATA")
  if (cluster.spec.walStorage) add("-wal", cluster.spec.walStorage.size, "PG_WAL")
  return out
}

/** `-rw` (the primary), `-ro` (replicas) and `-r` (any instance), plus the app user's secret. */
export function clusterServices(ctx: BuildCtx, cluster: K8sObject, ageMs: number): K8sObject[] {
  const name = cluster.metadata.name
  const ns = cluster.metadata.namespace!
  const svc = (suffix: string, role?: string): K8sObject => ({
    apiVersion: "v1",
    kind: "Service",
    metadata: meta(ctx, `${name}-${suffix}`, ns, ageMs, { labels: { "cnpg.io/cluster": name }, ownerReferences: [ownerRef(cluster)] }),
    spec: {
      type: "ClusterIP",
      clusterIP: `10.96.${ctx.r.int(0, 255)}.${ctx.r.int(2, 254)}`,
      selector: { "cnpg.io/cluster": name, ...(role ? { "cnpg.io/instanceRole": role } : { "cnpg.io/podRole": "instance" }) },
      ports: [{ name: "postgres", port: 5432, targetPort: 5432, protocol: "TCP" }],
    },
    status: { loadBalancer: {} },
  })
  const owner = cluster.spec.bootstrap?.initdb?.owner ?? "app"
  const db = cluster.spec.bootstrap?.initdb?.database ?? "app"
  const host = `${name}-rw.${ns}.svc`
  const b64 = (s: string) => btoa(s)
  return [
    svc("rw", "primary"),
    svc("ro", "replica"),
    svc("r"),
    {
      apiVersion: "v1",
      kind: "Secret",
      type: "kubernetes.io/basic-auth",
      metadata: meta(ctx, `${name}-app`, ns, ageMs, { labels: { "cnpg.io/cluster": name, "cnpg.io/reload": "true", "cnpg.io/userType": "app" }, ownerReferences: [ownerRef(cluster)] }),
      data: {
        username: b64(owner),
        password: b64("********"),
        dbname: b64(db),
        host: b64(`${name}-rw`),
        port: b64("5432"),
        uri: b64(`postgresql://${owner}:********@${host}:5432/${db}`),
        "jdbc-uri": b64(`jdbc:postgresql://${host}:5432/${db}?password=********&user=${owner}`),
      },
    },
  ]
}

// ------------------------------------------------------------------ status

const READY_PHASE = "Cluster in healthy state"

/**
 * The Cluster's status from its instance pods, as the operator reports it.
 * Conditions other than Ready (archiving, backups) and backup bookkeeping are
 * kept from `cluster.status`.
 */
export function clusterStatus(cluster: K8sObject, pods: K8sObject[]): Record<string, unknown> {
  const prev = (cluster.status ?? {}) as Record<string, unknown> & { conditions?: { type: string }[] }
  const want = Number(cluster.spec.instances ?? 1)
  const sorted = [...pods].sort((a, b) => a.metadata.name.localeCompare(b.metadata.name, undefined, { numeric: true }))
  const ready = sorted.filter(isPodReady)
  const primary = sorted.find((p) => p.metadata.labels?.["cnpg.io/instanceRole"] === "primary")
  const primaryReady = primary && isPodReady(primary)
  const creating = sorted.some((p) => p.status?.containerStatuses?.[0]?.state?.waiting?.reason === "ContainerCreating")
  const restartedAt = cluster.metadata.annotations?.["kubectl.kubernetes.io/restartedAt"]
  const restarting = !!restartedAt && sorted.some((p) => p.metadata.annotations?.["cnpg.io/restartedAt"] !== restartedAt || !isPodReady(p))
  const phase = restarting && sorted.length === want
    ? "Upgrading cluster"
    : !primaryReady
    ? "Setting up primary"
    : ready.length >= want && sorted.length === want
      ? READY_PHASE
      : creating || sorted.length < want
        ? "Creating a new replica"
        : "Waiting for the instances to become active"
  const healthy = phase === READY_PHASE
  const status = healthy ? "True" : "False"
  const prevReady = prev.conditions?.find((c) => c.type === "Ready") as { status?: string; lastTransitionTime?: string } | undefined
  const since = prevReady?.status === status ? prevReady.lastTransitionTime : undefined
  const readyCondition = {
    type: "Ready",
    status,
    reason: healthy ? "ClusterIsReady" : "ClusterIsNotReady",
    message: healthy ? "Cluster is Ready" : "Cluster Is Not Ready",
    lastTransitionTime: since ?? new Date().toISOString(),
  }
  const name = cluster.metadata.name
  return {
    ...prev,
    instances: sorted.length,
    readyInstances: ready.length,
    instanceNames: sorted.map((p) => p.metadata.name),
    instancesStatus: {
      healthy: ready.map((p) => p.metadata.name),
      ...(sorted.length > ready.length ? { failed: sorted.filter((p) => !isPodReady(p)).map((p) => p.metadata.name) } : {}),
    },
    currentPrimary: primary?.metadata.name,
    targetPrimary: primary?.metadata.name,
    phase,
    ...(phase === "Waiting for the instances to become active" ? { phaseReason: `Some instances are not yet active. Please wait.` } : { phaseReason: undefined }),
    image: cluster.spec.imageName,
    ...pgDataImageInfo(String(cluster.spec.imageName ?? "")),
    writeService: `${name}-rw`,
    readService: `${name}-r`,
    conditions: [readyCondition, ...(prev.conditions ?? []).filter((c) => c.type !== "Ready")],
  }
}

/** The image and the major version of the data directory, as the operator reports them. */
function pgDataImageInfo(image: string) {
  const major = Number.parseInt(image.split(":").pop() ?? "", 10)
  return Number.isNaN(major) ? {} : { pgDataImageInfo: { image, majorVersion: major } }
}

/** What the operator reports about managed roles. */
function rolesStatus(roles: RoleSeed[], owner: string) {
  const byStatus: Record<string, string[]> = { reconciled: [], "not-managed": [owner], reserved: ["postgres", "streaming_replica"] }
  const cannotReconcile: Record<string, string[]> = {}
  for (const r of roles) {
    if (r.error) {
      ;(byStatus["pending-reconciliation"] ??= []).push(r.name)
      cannotReconcile[r.name] = [r.error]
    } else byStatus.reconciled.push(r.name)
  }
  return { byStatus, ...(Object.keys(cannotReconcile).length ? { cannotReconcile } : {}) }
}

// ------------------------------------------------------------------ objects

const stamp = (d: Date) => d.toISOString().replace(/[-:T]/g, "").slice(0, 14)

export function cnpgObjects(c: ClusterSeed, ctx: BuildCtx): K8sObject[] {
  const seeds = POSTGRES[c.name] ?? []
  if (!c.namespaces.some((n) => n.name === "cnpg-system")) return []
  const r = ctx.r
  const out: K8sObject[] = []
  const short = shortName(c.name)
  const bucket = c.spec.provider === "eks" ? `s3://acme-pg-backups-${short}` : `gs://acme-pg-backups-${short}`
  const wal = () => `0000000${r.int(1, 3)}${String(r.int(0, 0xff)).padStart(8, "0")}000000${r.int(10, 99)}`.toUpperCase()

  for (const s of seeds) {
    if (!c.namespaces.some((n) => n.name === s.namespace)) continue
    const age = r.int(30, Math.max(31, c.ageDays - 20)) * DAY
    const owner = s.databases[0]?.owner ?? "app"
    const cluster: K8sObject = {
      apiVersion: API,
      kind: "Cluster",
      metadata: meta(ctx, s.name, s.namespace, age, { labels: { team: s.team, "app.kubernetes.io/part-of": s.namespace } }),
      spec: {
        description: `${s.namespace} database`,
        instances: s.instances,
        imageName: `${PG_IMAGE}:${s.version}`,
        primaryUpdateStrategy: "unsupervised",
        enableSuperuserAccess: false,
        postgresql: { parameters: s.parameters ?? {} },
        bootstrap: { initdb: { database: s.databases[0]?.name ?? "app", owner } },
        storage: { size: s.storage, storageClass: ctx.storageClass },
        ...(s.walStorage ? { walStorage: { size: s.walStorage, storageClass: ctx.storageClass } } : {}),
        resources: { requests: { cpu: s.cpu, memory: s.memory }, limits: { memory: s.memory } },
        affinity: { enablePodAntiAffinity: true, topologyKey: "topology.kubernetes.io/zone" },
        monitoring: { enablePodMonitor: true },
        ...(s.backups
          ? {
              backup: {
                retentionPolicy: c.spec.environment === "production" ? "30d" : "7d",
                barmanObjectStore: {
                  destinationPath: `${bucket}/${s.namespace}`,
                  ...(c.spec.provider === "eks" ? { s3Credentials: { inheritFromIAMRole: true } } : { googleCredentials: { gkeEnvironment: true } }),
                  wal: { compression: "gzip", maxParallel: 4 },
                  data: { compression: "gzip", jobs: 2 },
                },
              },
            }
          : {}),
        ...(s.roles.length
          ? {
              managed: {
                roles: s.roles.map((ro) => ({
                  name: ro.name,
                  ensure: ro.ensure ?? "present",
                  ...(ro.comment ? { comment: ro.comment } : {}),
                  login: ro.login ?? false,
                  ...(ro.inRoles ? { inRoles: ro.inRoles } : {}),
                  ...(ro.connectionLimit ? { connectionLimit: ro.connectionLimit } : { connectionLimit: -1 }),
                  ...(ro.login && ro.ensure !== "absent" ? { passwordSecret: { name: `${s.name}-${ro.name.replace(/_/g, "-")}` } } : {}),
                })),
              },
            }
          : {}),
      },
      status: {},
    }
    out.push(cluster)

    // Instances: the first is the primary; anti-affinity spreads them over nodes.
    const pods: K8sObject[] = []
    const podAge = r.int(2, 20) * DAY
    const offset = r.int(0, 9)
    for (let n = 1; n <= s.instances; n++) {
      const pending = s.pendingReplica && n === s.instances
      const state: PodState = pending ? "Unschedulable" : "Running"
      out.push(...instanceVolumes(ctx, cluster, n, age, !pending))
      const pod = makePod(ctx, cluster, instanceTemplate(cluster, n, n === 1 ? "primary" : "replica"), `${s.name}-${n}`, state, pending ? 40 * MIN : podAge)
      if (!pending) pod.spec.nodeName = ctx.nodes[(offset + n) % ctx.nodes.length]
      pods.push(pod)
    }
    out.push(...pods, ...clusterServices(ctx, cluster, age))
    for (const ro of s.roles.filter((x) => x.login && x.ensure !== "absent" && !x.error)) {
      out.push({
        apiVersion: "v1",
        kind: "Secret",
        type: "kubernetes.io/basic-auth",
        metadata: meta(ctx, `${s.name}-${ro.name.replace(/_/g, "-")}`, s.namespace, age, { labels: { "cnpg.io/reload": "true" } }),
        data: { username: btoa(ro.name), password: btoa("********") },
      })
    }

    // Backups: a daily schedule, the last week of runs, and continuous WAL archiving.
    const conditions: Record<string, unknown>[] = []
    let lastSuccessfulBackup: string | undefined
    let lastFailedBackup: string | undefined
    let firstRecoverabilityPoint: string | undefined
    if (s.backups) {
      const failing = s.backups === "failing"
      const denied = `googleapi: Error 403: pg-backups@acme-${short}.iam.gserviceaccount.com does not have storage.objects.create access to the Google Cloud Storage object. Permission 'storage.objects.create' denied on resource (or it may not exist)., forbidden`
      const scheduled: K8sObject = {
        apiVersion: API,
        kind: "ScheduledBackup",
        metadata: meta(ctx, `${s.name}-daily`, s.namespace, age, { labels: { team: s.team } }),
        spec: { schedule: "0 0 2 * * *", backupOwnerReference: "self", cluster: { name: s.name }, method: "barmanObjectStore", target: "prefer-standby", immediate: true },
        status: {},
      }
      out.push(scheduled)
      const today2am = new Date()
      today2am.setUTCHours(2, 0, 0, 0)
      if (today2am.getTime() > Date.now()) today2am.setUTCDate(today2am.getUTCDate() - 1)
      const next = new Date(today2am.getTime() + DAY)
      scheduled.status = { lastCheckTime: ago(r.int(1, 50) * MIN), lastScheduleTime: today2am.toISOString(), nextScheduleTime: next.toISOString() }
      // Failures started three days ago, when the bucket's IAM binding was dropped.
      const runs = Array.from({ length: 7 }, (_, i) => new Date(today2am.getTime() - i * DAY))
      const replica = pods.find((p) => p.metadata.name !== `${s.name}-1` && isPodReady(p)) ?? pods[0]
      const backup = (name: string, at: Date, opts: { owner?: K8sObject; failed?: boolean; running?: boolean; minutes?: number }) => {
        const started = at.toISOString()
        const stopped = new Date(at.getTime() + (opts.minutes ?? r.int(4, 18)) * MIN).toISOString()
        const phase = opts.failed ? "failed" : opts.running ? "running" : "completed"
        out.push({
          apiVersion: API,
          kind: "Backup",
          metadata: meta(ctx, name, s.namespace, Date.now() - at.getTime(), {
            labels: { "cnpg.io/cluster": s.name, ...(opts.owner ? { "cnpg.io/scheduled-backup": opts.owner.metadata.name } : {}) },
            ...(opts.owner ? { ownerReferences: [{ ...ownerRef(opts.owner), controller: true }] } : {}),
          }),
          spec: { cluster: { name: s.name }, method: "barmanObjectStore", target: "prefer-standby", online: true },
          status: {
            phase,
            method: "barmanObjectStore",
            online: true,
            startedAt: started,
            ...(opts.running ? {} : { stoppedAt: stopped }),
            serverName: s.name,
            destinationPath: `${bucket}/${s.namespace}`,
            instanceID: { podName: replica.metadata.name, ContainerID: `containerd://${r.hash(24)}` },
            ...(opts.failed
              ? { error: `can't execute barman-cloud-backup: exit status 4: ${denied}` }
              : { backupId: started.replace(/[-:]/g, "").slice(0, 15), beginWal: wal(), ...(opts.running ? {} : { endWal: wal(), beginLSN: `${r.int(1, 9)}/${r.hash(8).toUpperCase()}`, endLSN: `${r.int(1, 9)}/${r.hash(8).toUpperCase()}` }) }),
          },
        })
        return { started, stopped, phase }
      }
      for (const [i, at] of runs.entries()) {
        const failed = failing && i < 3
        const running = s.backupRunning && i === 0
        const at2 = running ? new Date(Date.now() - 4 * MIN) : at
        const b = backup(`${scheduled.metadata.name}-${stamp(at2)}`, at2, { owner: scheduled, failed, running })
        if (b.phase === "completed") lastSuccessfulBackup ??= b.stopped
        if (b.phase === "failed") lastFailedBackup ??= b.stopped
        firstRecoverabilityPoint = b.phase === "completed" ? b.stopped : firstRecoverabilityPoint
      }
      if (c.spec.environment === "production" && s.name === "payments-db") {
        // An on-demand backup before a risky migration; nothing owns it, so it outlives retention.
        const at = new Date(Date.now() - 12 * DAY - 3 * HOUR)
        backup(`${s.name}-before-ledger-partitions`, at, { minutes: 22 })
      }
      conditions.push(
        failing
          ? { type: "ContinuousArchiving", status: "False", reason: "ContinuousArchivingFailing", message: `unexpected failure invoking barman-cloud-wal-archive: exit status 4: ${denied}`, lastTransitionTime: ago(3 * DAY - 2 * HOUR) }
          : { type: "ContinuousArchiving", status: "True", reason: "ContinuousArchivingSuccess", message: "Continuous archiving is working", lastTransitionTime: ago(age - HOUR) },
        failing
          ? { type: "LastBackupSucceeded", status: "False", reason: "LastBackupFailed", message: `can't execute barman-cloud-backup: exit status 4: ${denied}`, lastTransitionTime: lastFailedBackup }
          : { type: "LastBackupSucceeded", status: "True", reason: "LastBackupSucceeded", message: "Backup was successful", lastTransitionTime: lastSuccessfulBackup },
      )
    }

    cluster.status = {
      conditions,
      timelineID: 1 + (s.pendingReplica ? 1 : 0),
      latestGeneratedNode: s.instances,
      ...(lastSuccessfulBackup ? { lastSuccessfulBackup, firstRecoverabilityPoint } : {}),
      ...(lastFailedBackup ? { lastFailedBackup } : {}),
      ...(s.roles.length ? { managedRolesStatus: rolesStatus(s.roles, owner) } : {}),
      certificates: { expirations: { [`${s.name}-ca`]: new Date(Date.now() + 80 * DAY).toISOString(), [`${s.name}-server`]: new Date(Date.now() + 80 * DAY).toISOString() } },
    }
    cluster.status = clusterStatus(cluster, pods)
    // Readiness reached long ago, not now.
    const readyCond = cluster.status.conditions.find((x: { type: string }) => x.type === "Ready")
    readyCond.lastTransitionTime = ago(readyCond.status === "True" ? podAge : 40 * MIN)

    // Databases, declared next to the cluster.
    for (const d of s.databases) {
      out.push({
        apiVersion: API,
        kind: "Database",
        metadata: meta(ctx, `${s.name}-${d.name}`, s.namespace, age, { labels: { team: s.team } }),
        spec: { name: d.name, owner: d.owner, cluster: { name: s.name }, ensure: "present", encoding: "UTF8", databaseReclaimPolicy: "retain" },
        status: d.error ? { applied: false, message: d.error, observedGeneration: 1 } : { applied: true, observedGeneration: 1 },
      })
    }

    // PgBouncer in front of the primary.
    if (s.pooler) {
      const poolerName = `${s.name}-pooler-rw`
      const pooler: K8sObject = {
        apiVersion: API,
        kind: "Pooler",
        metadata: meta(ctx, poolerName, s.namespace, age, { labels: { team: s.team } }),
        spec: {
          cluster: { name: s.name },
          instances: 2,
          type: "rw",
          pgbouncer: { poolMode: "transaction", parameters: { max_client_conn: "1000", default_pool_size: "25" } },
        },
        status: { instances: 2, secrets: { serverTLS: { name: `${s.name}-server` }, serverCA: { name: `${s.name}-ca` }, clientCA: { name: `${s.name}-ca` } } },
      }
      out.push(pooler)
      const chain = makeDeploymentChain(ctx, pooler, {
        name: poolerName,
        image: PGBOUNCER_IMAGE,
        replicas: 2,
        port: 5432,
        labels: { "cnpg.io/poolerName": poolerName, "cnpg.io/podRole": "pooler" },
        ageMs: age,
      })
      out.push(...chain)
    }
  }
  return out
}
