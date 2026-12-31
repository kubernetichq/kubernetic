// Strimzi on the EU production cluster: the Kafka the shop's events go
// through, and the Connect cluster that moves them on. A few things are off so
// the UI has something to show: a topic asks for more copies than there are
// brokers, a user's password is in a Secret that isn't there, a task of one
// connector failed and another connector is paused, a topic is left alone, and
// a second Kafka has no nodes.
//
// `settleStrimzi` is its operators in small: the seed runs it on what it
// declares, and the fake server on what changes.

import type { K8sObject } from "../../types"
import { makePod, makePvc, makeReplicaSet, meta, ownerRef, templateHash, workloadStatus, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng, type Rng } from "../rand"
import type { ClusterSeed } from "./fleet"

export const STRIMZI_NS = "strimzi"
export const STREAMING_NS = "streaming"
const API = "kafka.strimzi.io/v1"
const VERSION = "1.4.0"
const KAFKA_VERSION = "4.4.0"
const IMAGE = `quay.io/strimzi/kafka:${VERSION}-kafka-${KAFKA_VERSION}`
const CLUSTER = "strimzi.io/cluster"
const PAUSE = "strimzi.io/pause-reconciliation"
const RESTART = "strimzi.io/restart"
const ROLL = "strimzi.io/manual-rolling-update"
const MIRROR = "org.apache.kafka.connect.mirror"

const PLUGINS = [
  { class: "io.debezium.connector.postgresql.PostgresConnector", type: "source", version: "3.3.1.Final" },
  { class: "com.example.connect.WarehouseSinkConnector", type: "sink", version: "2.4.0" },
  { class: "com.example.connect.ObjectStoreSinkConnector", type: "sink", version: "1.9.2" },
  ...["MirrorCheckpointConnector", "MirrorHeartbeatConnector", "MirrorSourceConnector"].map((c) => ({ class: `${MIRROR}.${c}`, type: "source", version: KAFKA_VERSION })),
]

export const isStrimzi = (o: K8sObject) => o.apiVersion === API || (o.apiVersion === "core.strimzi.io/v1" && o.kind === "StrimziPodSet")
export const hasStrimzi = (c: ClusterSeed) => c.namespaces.some((n) => n.name === STRIMZI_NS)
export const kafkaOf = (o: K8sObject) => o.metadata.labels?.[CLUSTER]

const cond = (type: string, status: "True" | "False", ageMs: number, reason?: string, message?: string) => ({ type, status, lastTransitionTime: ago(ageMs), ...(reason ? { reason, message } : {}) })
const isPaused = (o: K8sObject) => o.metadata.annotations?.[PAUSE] === "true"
/** Its condition as its operators write a failure: a NotReady that is True, or for a topic a Ready that is False. */
const failed = (o: K8sObject, reason: string, message: string, ageMs: number) =>
  o.kind === "KafkaTopic" ? cond("Ready", "False", ageMs, reason, message) : cond("NotReady", "True", ageMs, reason, message)

interface Changes {
  add: K8sObject[]
  remove: K8sObject[]
}

/** What the operators do about `obj`, whose status they write in place. `objs` is all there is in its cluster. */
export function settleStrimzi(ctx: BuildCtx, obj: K8sObject, objs: K8sObject[], ageMs = 0): Changes {
  const ns = obj.metadata.namespace!
  const name = obj.metadata.name
  const there = objs.filter((o) => o.metadata.namespace === ns)
  const kind = (k: string) => there.filter((o) => o.kind === k)
  const add: K8sObject[] = []
  const remove: K8sObject[] = []
  const done = { add, remove }
  const annotations = obj.metadata.annotations
  const status = (conditions: unknown[], rest: Record<string, unknown> = {}) => {
    obj.status = { ...rest, conditions, observedGeneration: obj.metadata.generation }
  }
  if (obj.kind !== "StrimziPodSet" && isPaused(obj)) {
    const { conditions: _c, connectorStatus: _s, ...kept } = obj.status ?? {}
    void _c
    void _s
    status([cond("ReconciliationPaused", "True", ageMs)], kept)
    return done
  }
  const put = <T extends K8sObject>(o: T): T => {
    if (!there.some((x) => x.kind === o.kind && x.metadata.name === o.metadata.name)) add.push(o)
    return o
  }
  const podsOf = (set: K8sObject) => kind("Pod").filter((p) => p.metadata.ownerReferences?.[0]?.uid === set.metadata.uid)

  /** A StrimziPodSet of `replicas` pods, each with its disk where it has one. */
  const podSet = (owner: K8sObject, setName: string, container: string, labels: Record<string, string>, replicas: number, ids: number[], size?: string) => {
    const existing = kind("StrimziPodSet").find((o) => o.metadata.name === setName)
    const set: K8sObject = existing ?? {
      apiVersion: "core.strimzi.io/v1",
      kind: "StrimziPodSet",
      metadata: meta(ctx, setName, ns, ageMs, { labels, ownerReferences: [ownerRef(owner)] }),
      spec: { selector: { matchLabels: labels }, pods: [] },
    }
    put(set)
    const resources = { requests: { cpu: owner.spec.resources?.requests?.cpu ?? "250m", memory: owner.spec.resources?.requests?.memory ?? "1Gi" }, limits: { memory: owner.spec.resources?.limits?.memory ?? "2Gi" } }
    const pods = podsOf(set)
    remove.push(...pods.filter((p) => !ids.some((id) => p.metadata.name === `${setName}-${id}`)))
    for (const id of ids) {
      const pod = `${setName}-${id}`
      if (size && !kind("PersistentVolumeClaim").some((p) => p.metadata.name === `data-0-${pod}`)) {
        const { pvc, pv } = makePvc(ctx, ns, `data-0-${pod}`, size, labels, ageMs, true)
        add.push(pvc, ...(pv ? [pv] : []))
      }
      if (pods.some((p) => p.metadata.name === pod)) continue
      const made = makePod(ctx, set, { metadata: { labels: { ...labels, "strimzi.io/pod-name": pod } }, spec: { containers: [{ name: container, image: IMAGE, resources } as { name: string; image: string }] } }, pod, "Running", Math.min(ageMs, 9 * DAY))
      if (size) {
        made.spec.volumes = [{ name: "data-0", persistentVolumeClaim: { claimName: `data-0-${pod}` } }]
        made.spec.containers[0].volumeMounts = [{ name: "data-0", mountPath: "/var/lib/kafka/data-0" }]
      }
      // Never two on one node, where there are nodes enough.
      made.spec.nodeName = ctx.nodes[id % ctx.nodes.length] ?? made.spec.nodeName
      add.push(made)
    }
    set.status = { pods: replicas, readyPods: replicas, currentPods: replicas, observedGeneration: 1 }
  }

  /** A Deployment, with its pod, of the containers named. */
  const deployment = (suffix: string, containers: string[]) => {
    const labels = { [CLUSTER]: name, "strimzi.io/kind": "Kafka", "strimzi.io/name": `${name}-${suffix}` }
    if (kind("Deployment").some((d) => d.metadata.name === `${name}-${suffix}`)) return
    const spec = { containers: containers.map((c) => ({ name: c, image: `quay.io/strimzi/operator:${VERSION}`, resources: { requests: { cpu: "50m", memory: "256Mi" }, limits: { memory: "512Mi" } } })) }
    const deploy: K8sObject = {
      apiVersion: "apps/v1",
      kind: "Deployment",
      metadata: meta(ctx, `${name}-${suffix}`, ns, ageMs, { labels, ownerReferences: [ownerRef(obj)] }),
      spec: { replicas: 1, selector: { matchLabels: labels }, strategy: { type: "Recreate" }, template: { metadata: { labels }, spec } },
      status: {},
    }
    const rs = makeReplicaSet(ctx, deploy, templateHash(deploy.spec.template), 1, ageMs)
    const pod = makePod(ctx, rs, rs.spec.template, `${rs.metadata.name}-${ctx.r.hash(5)}`, "Running", Math.min(ageMs, 9 * DAY))
    for (const o of [rs, deploy]) workloadStatus(o, [pod])
    add.push(deploy, rs, pod)
  }

  /** A Service of its own, to the pods `selector` picks. */
  const service = (suffix: string, selector: Record<string, string>, ports: { name: string; port: number }[], headless = false) =>
    put({
      apiVersion: "v1",
      kind: "Service",
      metadata: meta(ctx, `${name}-${suffix}`, ns, ageMs, { labels: { [CLUSTER]: name, "strimzi.io/kind": obj.kind }, ownerReferences: [ownerRef(obj)] }),
      spec: { type: "ClusterIP", clusterIP: headless ? "None" : `10.96.${ctx.r.int(0, 255)}.${ctx.r.int(2, 254)}`, selector, ports: ports.map((p) => ({ ...p, targetPort: p.port, protocol: "TCP" })) },
      status: { loadBalancer: {} },
    })

  const pools = (kafka: string) => kind("KafkaNodePool").filter((p) => kafkaOf(p) === kafka)
  const brokers = (kafka: string) => pools(kafka).filter((p) => p.spec.roles.includes("broker")).reduce((n, p) => n + Number(p.spec.replicas), 0)

  switch (obj.kind) {
    case "Kafka": {
      if (!pools(name).length) {
        status([failed(obj, "InvalidResourceException", `No KafkaNodePools found for Kafka cluster ${name}. At least one KafkaNodePool with the label ${CLUSTER}: ${name} is needed.`, ageMs)])
        return done
      }
      const listeners = (obj.spec.kafka.listeners ?? []) as { name: string; port: number; type: string }[]
      const selector = { [CLUSTER]: name, "strimzi.io/kind": "Kafka", "strimzi.io/name": `${name}-kafka` }
      const ports = listeners.map((l) => ({ name: `tcp-${l.name}`, port: l.port }))
      service("kafka-bootstrap", selector, ports)
      service("kafka-brokers", selector, ports, true)
      if (obj.spec.entityOperator) deployment("entity-operator", ["topic-operator", "user-operator"])
      if (obj.spec.extraMetrics) deployment("extra-metrics", [`${name}-extra-metrics`])
      status([cond("Ready", "True", ageMs)], {
        clusterId: obj.status?.clusterId ?? ctx.r.hash(22),
        kafkaVersion: obj.spec.kafka.version ?? KAFKA_VERSION,
        kafkaMetadataVersion: obj.spec.kafka.metadataVersion ?? "4.4-IV0",
        operatorLastSuccessfulVersion: VERSION,
        kafkaNodePools: pools(name).map((p) => ({ name: p.metadata.name })),
        listeners: listeners.map((l) => {
          const host = l.type === "internal" ? `${name}-kafka-bootstrap.${ns}.svc` : `34.140.${ctx.r.int(0, 255)}.${ctx.r.int(2, 254)}`
          return { name: l.name, bootstrapServers: `${host}:${l.port}`, addresses: [{ host, port: l.port }] }
        }),
      })
      return done
    }
    case "KafkaNodePool": {
      const kafka = kafkaOf(obj)
      if (!kafka) return done
      // An ID is the cluster's: the next one no node of it has.
      const others = pools(kafka).filter((p) => p !== obj).flatMap((p) => (p.status?.nodeIds ?? []) as number[])
      const ids = ((obj.status?.nodeIds ?? []) as number[]).slice(0, Number(obj.spec.replicas))
      for (let id = 0; ids.length < Number(obj.spec.replicas); id++) if (!others.includes(id) && !ids.includes(id)) ids.push(id)
      const labels = { [CLUSTER]: kafka, "strimzi.io/kind": "Kafka", "strimzi.io/name": `${kafka}-kafka`, "strimzi.io/pool-name": name }
      podSet(obj, `${kafka}-${name}`, "kafka", labels, ids.length, ids, obj.spec.storage?.volumes?.[0]?.size)
      obj.status = { clusterId: ctx.r.hash(22), conditions: [], nodeIds: ids, replicas: ids.length, roles: obj.spec.roles, observedGeneration: obj.metadata.generation, labelSelector: Object.entries(labels).map(([k, v]) => `${k}=${v}`).join(",") }
      return done
    }
    case "StrimziPodSet": {
      if (annotations?.[ROLL] !== "true") return done
      delete annotations[ROLL]
      for (const p of podsOf(obj)) {
        remove.push(p)
        const { creationTimestamp: _t, resourceVersion: _r, uid: _u, ...kept } = p.metadata
        void [_t, _r, _u]
        const fresh = makePod(ctx, obj, { metadata: { labels: p.metadata.labels ?? {} }, spec: p.spec }, p.metadata.name, "Running", 0)
        fresh.metadata = { ...fresh.metadata, ...kept }
        fresh.spec.nodeName = p.spec.nodeName
        add.push(fresh)
      }
      return done
    }
    case "KafkaTopic": {
      const kafka = kafkaOf(obj)
      const n = brokers(kafka ?? "")
      const topicName = obj.spec.topicName ?? name
      if (annotations?.["strimzi.io/managed"] === "false") status([cond("Unmanaged", "True", ageMs)], { topicName })
      else if (Number(obj.spec.replicas) > n) {
        status([failed(obj, "KafkaError", `org.apache.kafka.common.errors.InvalidReplicationFactorException: Unable to replicate the partition ${obj.spec.replicas} time(s): The target replication factor of ${obj.spec.replicas} cannot be reached because only ${n} broker(s) are registered.`, ageMs)], { topicName })
      } else status([cond("Ready", "True", ageMs)], { topicName, topicId: obj.status?.topicId ?? ctx.r.hash(22) })
      return done
    }
    case "KafkaUser": {
      const auth = obj.spec.authentication
      const secret = auth?.password?.valueFrom?.secretKeyRef?.name
      if (secret && !kind("Secret").some((s) => s.metadata.name === secret)) {
        status([failed(obj, "ExecutionException", `java.util.concurrent.CompletionException: io.strimzi.operator.common.model.InvalidResourceException: Secret ${secret} in namespace ${ns} not found`, ageMs)])
        return done
      }
      if (auth && auth.type !== "tls-external") {
        const data: Record<string, string> = auth.type === "tls" ? { "ca.crt": "", "user.crt": "", "user.key": "", "user.p12": "", "user.password": "" } : { password: "", "sasl.jaas.config": "" }
        put({ apiVersion: "v1", kind: "Secret", type: "Opaque", metadata: meta(ctx, name, ns, ageMs, { labels: { [CLUSTER]: kafkaOf(obj) ?? "", "strimzi.io/kind": "KafkaUser" }, ownerReferences: [ownerRef(obj)] }), data: Object.fromEntries(Object.keys(data).map((k) => [k, btoa(`demo-${ctx.r.hash(16)}`)])) } as K8sObject)
      }
      status([cond("Ready", "True", ageMs)], { username: auth?.type?.startsWith("tls") ? `CN=${name}` : name, ...(auth && auth.type !== "tls-external" ? { secret: name } : {}) })
      return done
    }
    case "KafkaConnect": {
      const labels = { [CLUSTER]: name, "strimzi.io/kind": "KafkaConnect", "strimzi.io/name": `${name}-connect` }
      const replicas = Number(obj.spec.replicas)
      podSet(obj, `${name}-connect`, `${name}-connect`, labels, replicas, Array.from({ length: replicas }, (_, i) => i))
      service("connect-api", labels, [{ name: "rest-api", port: 8083 }])
      status([cond("Ready", "True", ageMs)], { url: `http://${name}-connect-api.${ns}.svc:8083`, replicas, labelSelector: Object.entries(labels).map(([k, v]) => `${k}=${v}`).join(","), connectorPlugins: PLUGINS })
      return done
    }
    case "KafkaConnector": {
      const connect = kind("KafkaConnect").find((c) => c.metadata.name === kafkaOf(obj))
      const plugin = PLUGINS.find((p) => p.class === obj.spec.class)
      if (!connect || !plugin) {
        status([failed(obj, connect ? "CompletionException" : "NoSuchResourceException", connect ? `io.strimzi.operator.cluster.operator.assembly.ConnectRestException: POST /connectors returned 400 (400): Failed to find any class that implements Connector and which name matches ${obj.spec.class}` : `KafkaConnect resource '${kafkaOf(obj)}' identified by label '${CLUSTER}' does not exist in namespace ${ns}.`, ageMs)], { tasksMax: 0 })
        return done
      }
      const state = { paused: "PAUSED", stopped: "STOPPED" }[obj.spec.state as string] ?? "RUNNING"
      const worker = (i: number) => `${connect.metadata.name}-connect-${i % Math.max(1, connect.spec.replicas)}.${connect.metadata.name}-connect.${ns}.svc:8083`
      // Restarted, what failed runs again.
      const restarted = annotations?.[RESTART]
      if (restarted) delete annotations[RESTART]
      const before = (obj.status?.connectorStatus?.tasks ?? []) as { state: string; trace?: string }[]
      const tasks = state === "STOPPED" ? [] : Array.from({ length: Number(obj.spec.tasksMax ?? 1) }, (_, id) => {
        const broken = !restarted && before[id]?.state === "FAILED"
        return { id, state: broken ? "FAILED" : state, worker_id: worker(id), ...(broken ? { trace: before[id].trace } : {}) }
      })
      const bad = tasks.filter((t) => t.state === "FAILED").map((t) => t.id)
      status([bad.length ? failed(obj, "Throwable", `The following tasks have failed: ${bad.join(", ")}, see connectorStatus for more details.`, ageMs) : cond("Ready", "True", ageMs)], {
        connectorStatus: { name, type: plugin.type, connector: { state, worker_id: worker(0) }, tasks },
        tasksMax: tasks.length,
        topics: obj.status?.topics ?? (obj.spec.config?.topics ? String(obj.spec.config.topics).split(",") : []),
      })
      return done
    }
  }
  return done
}

/** What is settled again once `obj` changed or went: what reads it. */
export const touchedBy = (obj: K8sObject, objs: K8sObject[]): K8sObject[] => {
  const mine = objs.filter((o) => isStrimzi(o) && o.metadata.namespace === obj.metadata.namespace)
  switch (obj.kind) {
    case "KafkaNodePool":
      return mine.filter((o) => (o.kind === "Kafka" && o.metadata.name === kafkaOf(obj)) || (o.kind === "KafkaTopic" && kafkaOf(o) === kafkaOf(obj)))
    case "Kafka":
      return mine.filter((o) => o.kind === "KafkaTopic" && kafkaOf(o) === obj.metadata.name)
    case "KafkaConnect":
      return mine.filter((o) => o.kind === "KafkaConnector" && kafkaOf(o) === obj.metadata.name)
  }
  return []
}

/** Messages a second a topic gets, and how many a group that reads it has yet to: by the metrics its cluster exports. */
export const TOPIC_RATE: Record<string, number> = { orders: 42, payments: 18, clicks: 640, "inventory-changes": 75, "dead-letters": 0.2 }
export const TOPIC_GROUPS: Record<string, [group: string, lag: number][]> = {
  orders: [["orders-api", 12], ["warehouse-sink", 4_800]],
  payments: [["payments-worker", 6]],
  clicks: [["clicks-to-lake", 310_000]],
  "inventory-changes": [["storefront-stock", 40]],
}

/** A line of one of its operators' logs: `Reconciliation #4(watch) Kafka(streaming/events): …`. */
export function strimziLogLine(container: string, objects: K8sObject[], r: Rng, when: string): string {
  const kinds = container === "topic-operator" ? ["KafkaTopic"] : container === "user-operator" ? ["KafkaUser"] : ["Kafka", "KafkaConnect"]
  const mine = objects.filter((o) => kinds.includes(o.kind) && o.apiVersion === API)
  const o = mine.length ? r.pick(mine) : undefined
  const line = (level: string, by: string, text: string) => `${when} ${level.padEnd(5)} ${by} - ${text}`
  if (!o) return line("INFO", "Main:120", "Cluster Operator verticle started")
  const of = `Reconciliation #${r.int(20, 900)}(${r.pick(["watch", "timer"])}) ${o.kind}(${o.metadata.namespace}/${o.metadata.name})`
  const why = (o.status?.conditions as { reason?: string; message?: string }[] | undefined)?.find((c) => c.message)
  if (o.metadata.annotations?.[PAUSE] === "true") return line("INFO", "AbstractOperator:402", `${of}: Reconciliation of ${o.kind} ${o.metadata.name} in namespace ${o.metadata.namespace} is paused`)
  if (why) return line("WARN", container === "topic-operator" ? "BatchingTopicController:942" : "AbstractOperator:561", `${of}: Reconciliation failed: ${why.message}`)
  return line("INFO", "AbstractOperator:534", `${of}: ${r.pick([`${o.kind} ${o.metadata.name} will be checked for creation or modification`, "reconciled"])}`)
}

// ---------------------------------------------------------------- the seed

export function strimziObjects(c: ClusterSeed, shared: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!hasStrimzi(c)) return []
  // On its own random stream, so the draws it takes don't reshuffle the cluster.
  const ctx = { ...shared, r: rng(`${c.name}/strimzi`) }
  const out: K8sObject[] = []
  const obj = (kind: string, name: string, days: number, spec: Record<string, unknown>, extra: { cluster?: string; annotations?: Record<string, string>; status?: Record<string, unknown> } = {}) => {
    const o: K8sObject = {
      apiVersion: API,
      kind,
      metadata: meta(ctx, name, STREAMING_NS, days * DAY, { ...(extra.cluster ? { labels: { [CLUSTER]: extra.cluster } } : {}), ...(extra.annotations ? { annotations: extra.annotations } : {}) }),
      spec,
      ...(extra.status ? { status: extra.status } : {}),
    }
    out.push(o)
    return o
  }
  // The operator's pod is found by what Strimzi labels it.
  for (const o of objs) if (o.kind === "Pod" && o.metadata.namespace === STRIMZI_NS) o.metadata.labels = { ...o.metadata.labels, "strimzi.io/kind": "cluster-operator" }

  const jbod = (size: string) => ({ type: "jbod", volumes: [{ id: 0, type: "persistent-claim", size, class: ctx.storageClass, deleteClaim: false, kraftMetadata: "shared" }] })
  const E = { cluster: "events" }
  obj("KafkaNodePool", "controller", 120, { replicas: 3, roles: ["controller"], storage: jbod("20Gi"), resources: { requests: { cpu: "250m", memory: "1Gi" }, limits: { memory: "1Gi" } } }, E)
  obj("KafkaNodePool", "broker", 120, { replicas: 3, roles: ["broker"], storage: jbod("500Gi"), resources: { requests: { cpu: "1", memory: "4Gi" }, limits: { memory: "4Gi" } } }, E)
  obj("Kafka", "events", 120, {
    kafka: {
      version: KAFKA_VERSION,
      listeners: [
        { name: "tls", port: 9093, type: "internal", tls: true, authentication: { type: "tls" } },
        { name: "scram", port: 9094, type: "loadbalancer", tls: true, authentication: { type: "scram-sha-512" } },
      ],
      authorization: { type: "simple" },
      config: { "default.replication.factor": 3, "min.insync.replicas": 2, "offsets.topic.replication.factor": 3, "transaction.state.log.replication.factor": 3, "transaction.state.log.min.isr": 2 },
    },
    entityOperator: { topicOperator: {}, userOperator: {} },
    extraMetrics: { topicRegex: ".*", groupRegex: ".*", prometheusEndpoint: {} },
  })
  // Its node pool was never applied.
  obj("Kafka", "clickstream", 2, {
    kafka: { listeners: [{ name: "plain", port: 9092, type: "internal", tls: false }], config: { "default.replication.factor": 1, "min.insync.replicas": 1 } },
    entityOperator: { topicOperator: {}, userOperator: {} },
  })

  const topic = (name: string, days: number, partitions: number, replicas: number, config?: Record<string, unknown>, annotations?: Record<string, string>) => obj("KafkaTopic", name, days, { partitions, replicas, ...(config ? { config } : {}) }, { ...E, annotations })
  topic("orders", 118, 12, 3, { "retention.ms": 604_800_000, "min.insync.replicas": 2 })
  topic("payments", 118, 12, 3, { "retention.ms": 2_592_000_000 })
  topic("clicks", 90, 24, 2, { "retention.ms": 86_400_000, "compression.type": "zstd" })
  topic("inventory-changes", 60, 6, 3, { "cleanup.policy": "compact" })
  topic("dead-letters", 60, 1, 3, undefined, { [PAUSE]: "true" })
  topic("audit-log", 1, 6, 5, { "retention.ms": 31_536_000_000 })

  const acl = (type: string, name: string, operations: string[], patternType = "literal") => ({ resource: { type, name, patternType }, operations })
  const user = (name: string, days: number, authentication: Record<string, unknown>, acls: unknown[], quotas?: Record<string, unknown>) => obj("KafkaUser", name, days, { authentication, authorization: { type: "simple", acls }, ...(quotas ? { quotas } : {}) }, E)
  user("orders-api", 118, { type: "tls" }, [acl("topic", "orders", ["Describe", "Read", "Write"]), acl("group", "orders-", ["Read"], "prefix")])
  user("payments-worker", 118, { type: "tls" }, [acl("topic", "payments", ["Describe", "Read", "Write"]), acl("topic", "orders", ["Describe", "Read"]), acl("group", "payments-worker", ["Read"])], { producerByteRate: 5_242_880, consumerByteRate: 10_485_760 })
  user("pipes", 90, { type: "tls" }, [acl("topic", "*", ["Describe", "Read", "Write", "Create"]), acl("group", "*", ["Read"])])
  user("reports", 3, { type: "scram-sha-512", password: { valueFrom: { secretKeyRef: { name: "reports-kafka-password", key: "password" } } } }, [acl("topic", "orders", ["Describe", "Read"])])

  obj("KafkaConnect", "pipes", 90, {
    replicas: 2,
    bootstrapServers: `events-kafka-bootstrap.${STREAMING_NS}.svc:9093`,
    groupId: "pipes",
    configStorageTopic: "pipes-configs",
    offsetStorageTopic: "pipes-offsets",
    statusStorageTopic: "pipes-status",
    tls: { trustedCertificates: [{ secretName: "events-cluster-ca-cert", pattern: "*.crt" }] },
    authentication: { type: "tls", certificateAndKey: { secretName: "pipes", certificate: "user.crt", key: "user.key" } },
    resources: { requests: { cpu: "500m", memory: "2Gi" }, limits: { memory: "2Gi" } },
  }, { annotations: { "strimzi.io/use-connector-resources": "true" } })
  const P = { cluster: "pipes" }
  obj("KafkaConnector", "inventory-cdc", 60, { class: PLUGINS[0].class, tasksMax: 1, autoRestart: { enabled: true }, config: { "database.hostname": "storefront-db-rw.storefront.svc", "topic.prefix": "inventory" } }, { ...P, status: { topics: ["inventory-changes"] } })
  obj("KafkaConnector", "orders-to-warehouse", 90, { class: PLUGINS[1].class, tasksMax: 3, config: { topics: "orders", "warehouse.url": "https://warehouse.example.com" } }, {
    ...P,
    status: { connectorStatus: { tasks: [{ state: "RUNNING" }, { state: "FAILED", trace: "org.apache.kafka.connect.errors.ConnectException: Exiting WorkerSinkTask due to unrecoverable exception: warehouse.example.com answered 503 after 10 attempts" }, { state: "RUNNING" }] } },
  })
  obj("KafkaConnector", "clicks-to-lake", 45, { class: PLUGINS[2].class, tasksMax: 2, state: "paused", config: { topics: "clicks", "flush.size": 10_000 } }, P)

  // As the operators get to them: nodes, then what runs on them.
  const order = ["KafkaNodePool", "Kafka", "KafkaTopic", "KafkaUser", "KafkaConnect", "KafkaConnector"]
  for (const o of [...out].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))) {
    const age = Date.now() - Date.parse(o.metadata.creationTimestamp!)
    const since = o.metadata.name === "orders-to-warehouse" ? 50 * MIN : o.metadata.name === "dead-letters" ? 20 * HOUR : age
    out.push(...settleStrimzi(ctx, o, [...objs, ...out], o.kind === "KafkaConnect" || o.kind === "Kafka" || o.kind === "KafkaNodePool" || o.kind === "KafkaUser" ? age : since).add)
  }
  return out
}
