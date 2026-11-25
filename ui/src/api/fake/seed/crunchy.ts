// Crunchy Data's Postgres Operator (PGO v5): the operator runs in
// postgres-operator and the search team's Postgres clusters live next to
// their app, built the way PGO builds them: a StatefulSet of one pod per
// instance (`<cluster>-<set>-<xxxx>`, its pod `-0`) with its pgdata volume,
// a pgBouncer Deployment, a Secret per user, and pgBackRest backups run as
// Jobs of a CronJob per schedule. A few things are off so the UI has
// something to show: staging's search-db can't write to its bucket so its
// backups fail, and a major upgrade there waits for the cluster to shut
// down; staging's search-reports is shut down.

import { parseApiVersion } from "@/lib/k8s"
import type { K8sObject } from "../../types"
import { isPodReady, makeDeploymentChain, makeEvent, makePod, makePvc, meta, ownerRef, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng, type Rng } from "../rand"
import { shortName, type ClusterSeed } from "./fleet"

export const PGO_GROUP = "postgres-operator.crunchydata.com"
export const PGO_API = `${PGO_GROUP}/v1beta1`
export const PGO_NS = "postgres-operator"
/** A PGO label: `postgres-operator.crunchydata.com/<key>`. */
export const pgoLabel = (key: string) => `${PGO_GROUP}/${key}`

export const isPgo = (o: K8sObject) => parseApiVersion(o.apiVersion).group === PGO_GROUP

const REGISTRY = "registry.developers.crunchydata.com/crunchydata"
const BUILD = "2534"
const MINOR: Record<number, string> = { 15: "15.14", 16: "16.10", 17: "17.6" }
export const pgoPostgresImage = (major: number) => `${REGISTRY}/crunchy-postgres:ubi9-${MINOR[major] ?? `${major}.0`}-${BUILD}`
const PGBACKREST_IMAGE = `${REGISTRY}/crunchy-pgbackrest:ubi9-2.56.0-${BUILD}`
const EXPORTER_IMAGE = `${REGISTRY}/crunchy-postgres-exporter:ubi9-0.17.1-${BUILD}`
const PGBOUNCER_IMAGE = `${REGISTRY}/crunchy-pgbouncer:ubi9-1.24-${BUILD}`
const UPGRADE_IMAGE = `${REGISTRY}/crunchy-upgrade:ubi9-17.6-${BUILD}`
const PGADMIN_IMAGE = `${REGISTRY}/crunchy-pgadmin4:ubi9-9.6-${BUILD}`

// ------------------------------------------------------------------ seeds

interface SetSeed {
  name: string
  replicas: number
  storage: string
  cpu: string
  memory: string
}

interface PgoSeed {
  name: string
  namespace: string
  team: string
  version: number
  sets: SetSeed[]
  users: { name: string; databases: string[] }[]
  maxConnections: number
  /** pgBouncer replicas in front of the primary. */
  pgbouncer?: number
  /** Weekly full and daily differential backups; `failing` can't write to the bucket. */
  backups?: "ok" | "failing"
  shutdown?: boolean
  /** A PGUpgrade to this major, waiting for the cluster to shut down. */
  upgradeTo?: number
  /** A PGUpgrade from this major that finished long ago. */
  upgradedFrom?: number
}

const searchDb = (opts: Partial<PgoSeed> & Pick<PgoSeed, "sets">): PgoSeed => ({
  name: "search-db",
  namespace: "search",
  team: "team-search",
  version: 16,
  users: [
    { name: "search", databases: ["search"] },
    { name: "indexer", databases: ["search", "synonyms"] },
  ],
  maxConnections: 200,
  backups: "ok",
  ...opts,
})

/** Postgres clusters per fleet cluster. */
const POSTGRES: Record<string, PgoSeed[]> = {
  "prod-eu-west-1": [searchDb({ sets: [{ name: "pgha1", replicas: 3, storage: "50Gi", cpu: "1", memory: "4Gi" }], pgbouncer: 2, upgradedFrom: 15 })],
  "staging-eu-west-1": [
    searchDb({ sets: [{ name: "pgha1", replicas: 2, storage: "10Gi", cpu: "500m", memory: "1Gi" }], backups: "failing", upgradeTo: 17 }),
    {
      name: "search-reports",
      namespace: "search",
      team: "team-search",
      version: 16,
      sets: [{ name: "instance1", replicas: 1, storage: "5Gi", cpu: "250m", memory: "512Mi" }],
      users: [{ name: "reports", databases: ["reports"] }],
      maxConnections: 100,
      shutdown: true,
    },
  ],
}

// ------------------------------------------------------------------ instances

/** The labels PGO gives an instance's pod and volume. */
export function instanceLabels(pg: K8sObject, set: string, instance: string): Record<string, string> {
  return {
    [pgoLabel("cluster")]: pg.metadata.name,
    [pgoLabel("instance-set")]: set,
    [pgoLabel("instance")]: instance,
    [pgoLabel("data")]: "postgres",
  }
}

type InstanceSet = { name: string; replicas?: number; resources?: unknown; dataVolumeClaimSpec?: { resources?: { requests?: { storage?: string } } } }

/**
 * One instance: its StatefulSet (one replica, none while the cluster is
 * shut down) and its pgdata volume, owned by the PostgresCluster. `role` is
 * what Patroni labels its pod: `master` or `replica`.
 */
export function pgoInstance(ctx: BuildCtx, pg: K8sObject, set: InstanceSet, suffix: string, role: "master" | "replica", ageMs: number): { sts: K8sObject; volumes: K8sObject[] } {
  const name = `${pg.metadata.name}-${set.name}-${suffix}`
  const labels = instanceLabels(pg, set.name, name)
  const exporter = !!pg.spec.monitoring?.pgmonitor?.exporter
  const restarted = pg.spec.metadata?.annotations?.restarted
  const sts: K8sObject = {
    apiVersion: "apps/v1",
    kind: "StatefulSet",
    metadata: meta(ctx, name, pg.metadata.namespace, ageMs, { labels: { ...labels }, ownerReferences: [ownerRef(pg)] }),
    spec: {
      replicas: pg.spec.shutdown ? 0 : 1,
      serviceName: `${pg.metadata.name}-pods`,
      selector: { matchLabels: { [pgoLabel("instance")]: name } },
      template: {
        metadata: {
          labels: {
            ...labels,
            [pgoLabel("role")]: role,
            [pgoLabel("patroni")]: `${pg.metadata.name}-ha`,
            ...(exporter ? { [pgoLabel("crunchy-postgres-exporter")]: "true" } : {}),
          },
          ...(restarted ? { annotations: { "kubectl.kubernetes.io/restartedAt": restarted } } : {}),
        },
        spec: {
          containers: [
            { name: "database", image: pg.spec.image ?? pgoPostgresImage(Number(pg.spec.postgresVersion)), ports: [{ name: "postgres", containerPort: 5432, protocol: "TCP" }], resources: structuredClone(set.resources ?? {}) },
            { name: "replication-cert-copy", image: pg.spec.image ?? pgoPostgresImage(Number(pg.spec.postgresVersion)) },
            ...(pg.spec.backups?.pgbackrest ? [{ name: "pgbackrest", image: PGBACKREST_IMAGE }, { name: "pgbackrest-config", image: PGBACKREST_IMAGE }] : []),
            ...(exporter ? [{ name: "exporter", image: EXPORTER_IMAGE, ports: [{ name: "exporter", containerPort: 9187, protocol: "TCP" }] }] : []),
          ],
          serviceAccountName: `${pg.metadata.name}-instance`,
        },
      },
    },
    status: {},
  }
  const size = set.dataVolumeClaimSpec?.resources?.requests?.storage ?? "1Gi"
  const { pvc, pv } = makePvc(ctx, pg.metadata.namespace!, `${name}-pgdata`, size, { ...labels, [pgoLabel("data")]: "postgres" }, ageMs, true)
  pvc.metadata.ownerReferences = [ownerRef(pg)]
  return { sts, volumes: [pvc, ...(pv ? [pv] : [])] }
}

/** `-primary` and `-replicas`, `-pgbouncer` in front, and a Secret per user. */
export function pgoServices(ctx: BuildCtx, pg: K8sObject, ageMs: number): K8sObject[] {
  const name = pg.metadata.name
  const ns = pg.metadata.namespace!
  const svc = (suffix: string, selector: Record<string, string>, port: number): K8sObject => ({
    apiVersion: "v1",
    kind: "Service",
    metadata: meta(ctx, `${name}-${suffix}`, ns, ageMs, { labels: { [pgoLabel("cluster")]: name }, ownerReferences: [ownerRef(pg)] }),
    spec: {
      type: "ClusterIP",
      clusterIP: `10.96.${ctx.r.int(0, 255)}.${ctx.r.int(2, 254)}`,
      selector,
      ports: [{ name: suffix === "pgbouncer" ? "pgbouncer" : "postgres", port, targetPort: port, protocol: "TCP" }],
    },
    status: { loadBalancer: {} },
  })
  const out = [
    svc("primary", { [pgoLabel("cluster")]: name, [pgoLabel("role")]: "master" }, 5432),
    svc("replicas", { [pgoLabel("cluster")]: name, [pgoLabel("role")]: "replica" }, 5432),
  ]
  if (pg.spec.proxy?.pgBouncer) out.push(svc("pgbouncer", { [pgoLabel("cluster")]: name, [pgoLabel("role")]: "pgbouncer" }, 5432))
  const host = `${name}-primary.${ns}.svc`
  for (const u of (pg.spec.users ?? []) as { name: string; databases?: string[] }[]) {
    const db = u.databases?.[0] ?? u.name
    out.push({
      apiVersion: "v1",
      kind: "Secret",
      type: "Opaque",
      metadata: meta(ctx, `${name}-pguser-${u.name}`, ns, ageMs, { labels: { [pgoLabel("cluster")]: name, [pgoLabel("pguser")]: u.name, [pgoLabel("role")]: "pguser" }, ownerReferences: [ownerRef(pg)] }),
      data: {
        user: btoa(u.name),
        password: btoa("********"),
        dbname: btoa(db),
        host: btoa(host),
        port: btoa("5432"),
        uri: btoa(`postgresql://${u.name}:********@${host}:5432/${db}`),
        "jdbc-uri": btoa(`jdbc:postgresql://${host}:5432/${db}?password=********&user=${u.name}`),
        ...(pg.spec.proxy?.pgBouncer ? { "pgbouncer-host": btoa(`${name}-pgbouncer.${ns}.svc`), "pgbouncer-port": btoa("5432") } : {}),
      },
    })
  }
  return out
}

/** pgBouncer in front of the primary, scaled to nothing while the cluster is shut down. */
export function pgoPgbouncer(ctx: BuildCtx, pg: K8sObject, ageMs: number): K8sObject[] {
  const name = pg.metadata.name
  return makeDeploymentChain(ctx, pg, {
    name: `${name}-pgbouncer`,
    image: PGBOUNCER_IMAGE,
    replicas: pg.spec.shutdown ? 0 : Number(pg.spec.proxy.pgBouncer.replicas ?? 1),
    port: 5432,
    labels: { [pgoLabel("cluster")]: name, [pgoLabel("role")]: "pgbouncer" },
    ageMs,
  })
}

/** A pgBackRest backup Job: scheduled (from a CronJob) or manual. */
export function pgoBackupJob(ctx: BuildCtx, pg: K8sObject, name: string, type: "full" | "diff" | "manual", ageMs: number, owner?: K8sObject): K8sObject {
  const labels = {
    [pgoLabel("cluster")]: pg.metadata.name,
    [pgoLabel("pgbackrest")]: "",
    [pgoLabel("pgbackrest-backup")]: type === "manual" ? "manual" : "scheduled",
    ...(type === "manual" ? {} : { [pgoLabel("pgbackrest-cronjob")]: type }),
    [pgoLabel("pgbackrest-repo")]: "repo1",
  }
  const args = type === "manual" ? (pg.spec.backups?.pgbackrest?.manual?.options ?? ["--type=full"]) : [`--type=${type}`]
  return {
    apiVersion: "batch/v1",
    kind: "Job",
    metadata: meta(ctx, name, pg.metadata.namespace, ageMs, { labels: { ...labels }, ownerReferences: [ownerRef(owner ?? pg)] }),
    spec: {
      backoffLimit: 2,
      template: {
        metadata: { labels: { ...labels } },
        spec: { restartPolicy: "Never", containers: [{ name: "pgbackrest", image: PGBACKREST_IMAGE, command: ["/opt/crunchy/bin/pgbackrest"], args: ["backup", "--stanza=db", "--repo=1", ...args] }] },
      },
    },
    status: {},
  }
}

// ------------------------------------------------------------------ status

/**
 * The PostgresCluster's status as PGO reports it: each instance set's
 * replicas from its StatefulSets, pgBouncer's, and the rest (pgBackRest's
 * bookkeeping, conditions) kept from `pg.status`.
 */
export function postgresClusterStatus(pg: K8sObject, statefulSets: K8sObject[], pgbouncer?: K8sObject): Record<string, unknown> {
  const prev = (pg.status ?? {}) as Record<string, unknown>
  const sets = (pg.spec.instances ?? []) as InstanceSet[]
  return {
    ...prev,
    instances: sets.map((s) => {
      const own = statefulSets.filter((x) => x.metadata.labels?.[pgoLabel("instance-set")] === s.name)
      return {
        name: s.name,
        replicas: own.reduce((n, x) => n + Number(x.spec?.replicas ?? 0), 0),
        readyReplicas: own.reduce((n, x) => n + Number(x.status?.readyReplicas ?? 0), 0),
        updatedReplicas: own.reduce((n, x) => n + Number(x.status?.updatedReplicas ?? x.status?.readyReplicas ?? 0), 0),
      }
    }),
    ...(pg.spec.proxy?.pgBouncer
      ? { proxy: { pgBouncer: { replicas: Number(pgbouncer?.spec?.replicas ?? 0), readyReplicas: Number(pgbouncer?.status?.readyReplicas ?? 0) } } }
      : {}),
    postgresVersion: pg.spec.postgresVersion,
    observedGeneration: pg.metadata.generation,
  }
}

/**
 * A PGUpgrade's conditions, as PGO sets them: it needs the cluster to say it
 * may (`allow-upgrade` naming it) and to be shut down before it runs.
 */
export function pgUpgradeConditions(u: K8sObject, pg: K8sObject | undefined, now: string): Record<string, unknown>[] | undefined {
  if (u.status?.conditions?.some((c: { type: string; status: string }) => c.type === "Succeeded")) return undefined
  const progressing = (status: string, reason: string, message: string) => [{ type: "Progressing", status, reason, message, lastTransitionTime: now, observedGeneration: u.metadata.generation ?? 1 }]
  if (!pg) return progressing("False", "PGClusterNotFound", `PostgresCluster ${u.spec?.postgresClusterName} not found`)
  if (pg.metadata.annotations?.[pgoLabel("allow-upgrade")] !== u.metadata.name)
    return progressing("False", "PGClusterMissingRequiredAnnotation", `PostgresCluster ${pg.metadata.name} lacks the required annotation ${pgoLabel("allow-upgrade")}: ${u.metadata.name}`)
  if (!pg.spec.shutdown) return progressing("False", "PGClusterNotShutdown", "PostgresCluster instances still running")
  return progressing("True", "PGUpgradeProgressing", "Upgrade running")
}

// ------------------------------------------------------------------ objects

/** The suffix PGO gives an instance: four of Kubernetes' random-name letters. */
export const instanceSuffix = (r: Rng) => r.hash(4)

export function pgoObjects(c: ClusterSeed, ctx: BuildCtx): K8sObject[] {
  if (!c.namespaces.some((n) => n.name === PGO_NS)) return []
  // A stream of its own, so adding PGO doesn't reshuffle what the rest of the cluster draws.
  const own: BuildCtx = { ...ctx, r: rng(`${c.name}/pgo`) }
  const r = own.r
  const out: K8sObject[] = []
  const short = shortName(c.name)
  const gke = c.spec.provider === "gke"
  for (const s of POSTGRES[c.name] ?? []) {
    if (!c.namespaces.some((n) => n.name === s.namespace)) continue
    const age = r.int(40, Math.max(41, c.ageDays - 30)) * DAY
    const pg: K8sObject = {
      apiVersion: PGO_API,
      kind: "PostgresCluster",
      metadata: meta(own, s.name, s.namespace, age, {
        labels: { team: s.team, "app.kubernetes.io/part-of": s.namespace },
        ...(s.upgradeTo ? { annotations: { [pgoLabel("allow-upgrade")]: `${s.name}-to-${s.upgradeTo}` } } : {}),
      }),
      spec: {
        postgresVersion: s.version,
        image: pgoPostgresImage(s.version),
        instances: s.sets.map((x) => ({
          name: x.name,
          replicas: x.replicas,
          dataVolumeClaimSpec: { accessModes: ["ReadWriteOnce"], storageClassName: ctx.storageClass, resources: { requests: { storage: x.storage } } },
          resources: { requests: { cpu: x.cpu, memory: x.memory }, limits: { memory: x.memory } },
          affinity: { podAntiAffinity: { preferredDuringSchedulingIgnoredDuringExecution: [{ weight: 1, podAffinityTerm: { topologyKey: "kubernetes.io/hostname", labelSelector: { matchLabels: { [pgoLabel("cluster")]: s.name, [pgoLabel("instance-set")]: x.name } } } }] } },
        })),
        users: s.users.map((u) => ({ name: u.name, databases: u.databases, options: "NOSUPERUSER" })),
        patroni: { dynamicConfiguration: { postgresql: { parameters: { max_connections: s.maxConnections, shared_buffers: "512MB", log_min_duration_statement: 1000 } } } },
        monitoring: { pgmonitor: { exporter: { image: EXPORTER_IMAGE } } },
        ...(s.backups
          ? {
              backups: {
                pgbackrest: {
                  image: PGBACKREST_IMAGE,
                  global: { "repo1-retention-full": "4", "repo1-retention-full-type": "count", "repo1-path": `/pgbackrest/${s.namespace}/${s.name}/repo1` },
                  repos: [{ name: "repo1", schedules: { full: "0 1 * * 0", differential: "0 1 * * 1-6" }, ...(gke ? { gcs: { bucket: `acme-pgbackrest-${short}` } } : { s3: { bucket: `acme-pgbackrest-${short}`, endpoint: "s3.amazonaws.com", region: "us-east-1" } }) }],
                  manual: { repoName: "repo1", options: ["--type=full"] },
                },
              },
            }
          : {}),
        ...(s.pgbouncer ? { proxy: { pgBouncer: { image: PGBOUNCER_IMAGE, replicas: s.pgbouncer } } } : {}),
        ...(s.shutdown ? { shutdown: true } : {}),
      },
      status: {},
    }
    out.push(pg)

    // Instances: one StatefulSet each, the first's pod the primary; replicas spread over nodes.
    const podAge = r.int(2, 25) * DAY
    const offset = r.int(0, 9)
    const statefulSets: K8sObject[] = []
    let n = 0
    for (const set of pg.spec.instances as InstanceSet[]) {
      for (let i = 0; i < (set.replicas ?? 1); i++, n++) {
        const { sts, volumes } = pgoInstance(own, pg, set, instanceSuffix(r), n === 0 ? "master" : "replica", age)
        out.push(sts, ...volumes)
        statefulSets.push(sts)
        if (s.shutdown) {
          sts.status = { replicas: 0, readyReplicas: 0, availableReplicas: 0, currentReplicas: 0, updatedReplicas: 0, observedGeneration: 1 }
          continue
        }
        const tpl = { ...sts.spec.template, metadata: { ...sts.spec.template.metadata, labels: { ...sts.spec.template.metadata.labels, "statefulset.kubernetes.io/pod-name": `${sts.metadata.name}-0` } } }
        const pod = makePod(own, sts, tpl, `${sts.metadata.name}-0`, "Running", podAge)
        pod.spec.nodeName = ctx.nodes[(offset + n) % ctx.nodes.length]
        out.push(pod)
        const ready = isPodReady(pod) ? 1 : 0
        sts.status = { replicas: 1, readyReplicas: ready, availableReplicas: ready, currentReplicas: 1, updatedReplicas: 1, observedGeneration: 1 }
      }
    }
    out.push(...pgoServices(own, pg, age))
    const bouncer = s.pgbouncer ? pgoPgbouncer(own, pg, age) : []
    out.push(...bouncer)

    // Backups: a weekly full and daily differentials, the last two weeks of runs kept.
    const scheduledBackups: Record<string, unknown>[] = []
    if (s.backups) {
      const failing = s.backups === "failing"
      const cron = (type: "full" | "diff", schedule: string): K8sObject => ({
        apiVersion: "batch/v1",
        kind: "CronJob",
        metadata: meta(own, `${s.name}-repo1-${type}`, s.namespace, age, {
          labels: { [pgoLabel("cluster")]: s.name, [pgoLabel("pgbackrest")]: "", [pgoLabel("pgbackrest-cronjob")]: type, [pgoLabel("pgbackrest-repo")]: "repo1" },
          ownerReferences: [ownerRef(pg)],
        }),
        spec: { schedule, concurrencyPolicy: "Forbid", suspend: !!s.shutdown, jobTemplate: { spec: pgoBackupJob(own, pg, "template", type, 0).spec } },
        status: {},
      })
      const full = cron("full", "0 1 * * 0")
      const diff = cron("diff", "0 1 * * 1-6")
      out.push(full, diff)
      // Failures started three days ago, when the bucket's IAM binding was dropped.
      const today1am = new Date()
      today1am.setUTCHours(1, 0, 0, 0)
      if (today1am.getTime() > Date.now()) today1am.setUTCDate(today1am.getUTCDate() - 1)
      for (let d = 13; d >= 0; d--) {
        const at = new Date(today1am.getTime() - d * DAY)
        const type = at.getUTCDay() === 0 ? "full" : "diff"
        const owner = type === "full" ? full : diff
        const ageMs = Date.now() - at.getTime()
        const failed = failing && d < 3
        const minutes = type === "full" ? r.int(14, 30) : r.int(2, 6)
        const job = pgoBackupJob(own, pg, `${owner.metadata.name}-${Math.floor(at.getTime() / MIN)}`, type, ageMs, owner)
        const finished = ago(ageMs - (failed ? 1 : minutes) * MIN)
        job.status = failed
          ? { startTime: at.toISOString(), failed: 3, conditions: [{ type: "Failed", status: "True", reason: "BackoffLimitExceeded", message: "Job has reached the specified backoff limit", lastTransitionTime: finished }] }
          : { startTime: at.toISOString(), completionTime: finished, succeeded: 1, conditions: [{ type: "Complete", status: "True", lastTransitionTime: finished }] }
        out.push(job)
        if (failed) out.push(makeEvent(own, job, "Warning", "BackoffLimitExceeded", "Job has reached the specified backoff limit", { ageMs: ageMs - 6 * MIN, source: "job-controller" }))
        scheduledBackups.unshift({ name: job.metadata.name, cronJobName: owner.metadata.name, repo: "repo1", type, startTime: at.toISOString(), ...(failed ? { failed: 3 } : { completionTime: finished, succeeded: 1 }) })
        if (d === 0) {
          owner.status = { lastScheduleTime: at.toISOString(), ...(failed ? {} : { lastSuccessfulTime: finished }) }
        }
      }
      if (!full.status?.lastScheduleTime) {
        const lastFull = scheduledBackups.find((b) => b.type === "full")
        full.status = lastFull ? { lastScheduleTime: lastFull.startTime, ...(lastFull.succeeded ? { lastSuccessfulTime: lastFull.completionTime } : {}) } : {}
      }
    }

    pg.status = {
      conditions: [
        ...(s.backups ? [{ type: "PGBackRestReplicaRepoReady", status: "True", reason: "StanzaCreated", message: "pgBackRest replica create repo is ready for backups", lastTransitionTime: ago(age - HOUR), observedGeneration: 1 }] : []),
        ...(s.backups ? [{ type: "PGBackRestReplicaCreate", status: "True", reason: "RepoBackupComplete", message: "pgBackRest replica creation is now possible", lastTransitionTime: ago(age - HOUR), observedGeneration: 1 }] : []),
        ...(s.pgbouncer ? [{ type: "ProxyAvailable", status: "True", reason: "DeploymentAvailable", message: "pgBouncer is ready", lastTransitionTime: ago(podAge), observedGeneration: 1 }] : []),
      ],
      ...(s.backups ? { pgbackrest: { repos: [{ name: "repo1", stanzaCreated: true, repoOptionsHash: r.hash(10) }], scheduledBackups } } : {}),
      patroni: { systemIdentifier: String(7_000_000_000_000_000_000 + r.int(0, 999_999_999) * 1000) },
      monitoring: { exporterConfiguration: r.hash(10) },
      usersRevision: r.hash(10),
      databaseRevision: r.hash(10),
    }
    pg.status = postgresClusterStatus(pg, statefulSets, bouncer.find((o) => o.kind === "Deployment"))

    // Major upgrades: one done months ago, one waiting for the cluster to stop.
    if (s.upgradedFrom) {
      const at = ago(age / 2)
      out.push({
        apiVersion: PGO_API,
        kind: "PGUpgrade",
        metadata: meta(own, `${s.name}-to-${s.version}`, s.namespace, age / 2, { labels: { team: s.team } }),
        spec: { postgresClusterName: s.name, fromPostgresVersion: s.upgradedFrom, toPostgresVersion: s.version, image: UPGRADE_IMAGE, toPostgresImage: pgoPostgresImage(s.version) },
        status: {
          conditions: [
            { type: "Progressing", status: "False", reason: "PGUpgradeSucceeded", message: "Upgrade done", lastTransitionTime: at, observedGeneration: 1 },
            { type: "Succeeded", status: "True", reason: "PGUpgradeSucceeded", message: "Upgrade done", lastTransitionTime: at, observedGeneration: 1 },
          ],
          observedGeneration: 1,
        },
      })
    }
    if (s.upgradeTo) {
      const u: K8sObject = {
        apiVersion: PGO_API,
        kind: "PGUpgrade",
        metadata: meta(own, `${s.name}-to-${s.upgradeTo}`, s.namespace, 2 * DAY, { labels: { team: s.team } }),
        spec: { postgresClusterName: s.name, fromPostgresVersion: s.version, toPostgresVersion: s.upgradeTo, image: UPGRADE_IMAGE, toPostgresImage: pgoPostgresImage(s.upgradeTo) },
        status: { observedGeneration: 1 },
      }
      u.status.conditions = pgUpgradeConditions(u, pg, ago(2 * DAY))
      out.push(u)
    }
  }

  // pgAdmin for the search team, its servers the team's Postgres clusters.
  if (out.some((o) => o.kind === "PostgresCluster" && o.metadata.namespace === "search") && c.spec.environment === "production") {
    const age = 60 * DAY
    const admin: K8sObject = {
      apiVersion: PGO_API,
      kind: "PGAdmin",
      metadata: meta(own, "search-pgadmin", "search", age, { labels: { team: "team-search" } }),
      spec: {
        image: PGADMIN_IMAGE,
        dataVolumeClaimSpec: { accessModes: ["ReadWriteOnce"], resources: { requests: { storage: "1Gi" } } },
        serverGroups: [{ name: "search", postgresClusterSelector: { matchLabels: { team: "team-search" } } }],
        users: [{ username: "search-oncall@acme.io", role: "Administrator", passwordRef: { name: "search-pgadmin-oncall", key: "password" } }],
      },
      status: { observedGeneration: 1, majorVersion: 9 },
    }
    const sts: K8sObject = {
      apiVersion: "apps/v1",
      kind: "StatefulSet",
      metadata: meta(own, "pgadmin-search-pgadmin", "search", age, { labels: { [pgoLabel("pgadmin")]: "search-pgadmin" }, ownerReferences: [ownerRef(admin)] }),
      spec: {
        replicas: 1,
        serviceName: "pgadmin-search-pgadmin",
        selector: { matchLabels: { [pgoLabel("pgadmin")]: "search-pgadmin" } },
        template: {
          metadata: { labels: { [pgoLabel("pgadmin")]: "search-pgadmin", [pgoLabel("data")]: "pgadmin" } },
          spec: { containers: [{ name: "pgadmin", image: PGADMIN_IMAGE, ports: [{ name: "pgadmin", containerPort: 5050, protocol: "TCP" }], resources: { requests: { cpu: "100m", memory: "256Mi" }, limits: { memory: "512Mi" } } }] },
        },
      },
      status: { replicas: 1, readyReplicas: 1, availableReplicas: 1, currentReplicas: 1, updatedReplicas: 1, observedGeneration: 1 },
    }
    const pod = makePod(own, sts, { ...sts.spec.template, metadata: { labels: { ...sts.spec.template.metadata.labels, "statefulset.kubernetes.io/pod-name": "pgadmin-search-pgadmin-0" } } }, "pgadmin-search-pgadmin-0", "Running", 9 * DAY)
    out.push(admin, sts, pod)
  }
  return out
}
