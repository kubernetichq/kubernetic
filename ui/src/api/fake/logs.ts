import type { K8sObject } from "../types"
import { argoLogLine } from "./argoLogs"
import { fluxController, fluxLogLine } from "./fluxLogs"
import { rng, type Rng } from "./rand"
import { gatekeeperLogLine } from "./seed/gatekeeper"
import { collectorCrashLines, collectorLogLine, isCollectorImage } from "./seed/opentelemetry"
import { karpenterLogLine } from "./seed/karpenter"
import { argoStepLogLine, argoStepLogs, argoWorkflowsLogLine, isStepPod } from "./seed/argoWorkflows"
import { rolloutsLogLine } from "./seed/rollouts"
import { sealedSecretsLogLine } from "./seed/sealedSecrets"
import { stepLogLine, stepLogs, tektonLogLine } from "./seed/tekton"
import { longhornLogLine } from "./seed/longhorn"
import { olmLogLine } from "./seed/olm"
import { strimziLogLine } from "./seed/strimzi"
import { isVeleroServer, veleroLogLine } from "./seed/velero"

const PATHS = ["/", "/api/cart", "/api/products?page=2", "/api/checkout", "/healthz", "/static/app.3f9a1c.js", "/api/payments/intents", "/api/search?q=shoes"]
const LEVELS = ["info", "info", "info", "info", "debug", "warn"]

/** Plausible log lines for a pod's container, derived from its image, the last written at `until`. `reconciled` is what Flux's and Argo CD's controllers and Velero's server there write about. */
export function fakeLogs(pod: K8sObject, container: string, reconciled: K8sObject[] = [], tail = 1000, until = Date.now()): string[] {
  const r = rng(`${pod.metadata.uid}/${container}`)
  const init = pod.spec.initContainers?.find((x: { name: string }) => x.name === container)
  const c = init ?? pod.spec.containers.find((x: { name: string }) => x.name === container) ?? pod.spec.containers[0]
  const image: string = c?.image ?? ""
  const waiting = pod.status?.containerStatuses?.find((s: { name: string }) => s.name === container)?.state?.waiting?.reason
  const lines: string[] = []
  const now = until
  const n = Math.min(tail, 160)
  // Increasing, as a container writes them, so several pods' lines interleave.
  const step = r.int(800, 9000)
  const times = Array.from({ length: n }, (_, i) => new Date(now - (n - i) * step - r.int(0, step - 1)).toISOString())
  const ts = (i: number) => times[i]

  if (pod.metadata.labels?.["tekton.dev/taskRun"]) return stepLogs(pod, container)
  if (isStepPod(pod)) return argoStepLogs(pod, container)
  // One that only copies files and ends, as an agent's does, says nothing.
  if (init && init.restartPolicy !== "Always") return []
  if (waiting === "ImagePullBackOff" || waiting === "ContainerCreating") return []
  if (waiting === "CrashLoopBackOff") {
    const why = isCollectorImage(image) && collectorCrashLines(pod, reconciled, ts(0))
    if (why) return why
    return [
      `${ts(0)} {"level":"info","msg":"starting ${container}","version":"${image.split(":")[1]}"}`,
      `${ts(1)} {"level":"info","msg":"loading configuration","source":"env"}`,
      `${ts(2)} {"level":"info","msg":"connecting to database","host":"payments-db-rw.payments.svc.cluster.local:5432"}`,
      `${ts(3)} {"level":"warn","msg":"database connection attempt failed","attempt":1,"err":"dial tcp 10.96.14.3:5432: connect: connection refused"}`,
      `${ts(4)} {"level":"warn","msg":"database connection attempt failed","attempt":2,"err":"dial tcp 10.96.14.3:5432: connect: connection refused"}`,
      `${ts(5)} {"level":"error","msg":"migration 0042_ledger_partitions requires schema version >= 41, found 39"}`,
      `${ts(6)} panic: run migrations: schema version mismatch (want >= 41, have 39)`,
      ``,
      `goroutine 1 [running]:`,
      `main.main()`,
      `\t/src/cmd/worker/main.go:88 +0x3a5`,
      `exit status 2`,
    ]
  }
  for (let i = 0; i < n; i++) lines.push(logLine(pod, container, image, r, ts(i), reconciled))
  return lines
}

/** One line such as the container's image writes, at `at`. */
export function logLine(pod: K8sObject, container: string, image: string, r: Rng, at: string, reconciled: K8sObject[] = []): string {
  const controller = fluxController(image)
  if (controller) return fluxLogLine(controller, reconciled, r, at)
  const olm = olmLogLine(container, reconciled, r, at)
  if (olm) return olm
  if (container === "longhorn-manager") return longhornLogLine(reconciled.filter((o) => o.apiVersion.startsWith("longhorn.io/")), r, at)
  if (image.startsWith("quay.io/strimzi/operator:")) return strimziLogLine(container, reconciled, r, at)
  if (isVeleroServer(container, image)) return veleroLogLine(reconciled, r, at)
  if (pod.metadata.labels?.["tekton.dev/taskRun"]) return stepLogLine(container, r, at)
  if (isStepPod(pod)) return argoStepLogLine(pod, container, r, at)
  if (container === "workflow-controller") return argoWorkflowsLogLine(reconciled, r, at)
  if (container === "tekton-pipelines-controller") return tektonLogLine(reconciled, r, at)
  if (container === "karpenter") return karpenterLogLine(reconciled, r, at)
  if (image.includes("sealed-secrets")) return sealedSecretsLogLine(reconciled, r, at)
  if (isCollectorImage(image)) return collectorLogLine(pod, reconciled, r, at)
  if (container === "gatekeeper-audit") return gatekeeperLogLine(reconciled, r, at)
  if (container === "argo-rollouts") return rolloutsLogLine(reconciled, r, at)
  if (container === "argocd-application-controller") return argoLogLine(reconciled, r, at)
  if (image.includes("cloudnative-pg/postgresql")) {
    // CloudNativePG's instance manager wraps Postgres' own log records in JSON.
    const db = pod.metadata.labels?.["cnpg.io/cluster"] ?? "app"
    const record = r.pick([
      `"message":"checkpoint starting: time"`,
      `"message":"checkpoint complete: wrote ${r.int(40, 900)} buffers (${r.int(1, 9)}.${r.int(0, 9)}%)"`,
      `"message":"connection authorized: user=app database=${db.replace(/-db$/, "")} SSL enabled (protocol=TLSv1.3)"`,
      `"message":"automatic vacuum of table \\"${db.replace(/-db$/, "")}.public.${r.pick(["ledger_entries", "orders", "sessions"])}\\": index scans: 1"`,
    ])
    return (
      r.next() < 0.1
        ? `{"level":"info","ts":"${at}","logger":"wal-archive","msg":"Archived WAL file","logging_pod":"${pod.metadata.name}","walName":"pg_wal/0000000${r.int(1, 3)}000000${r.int(10, 99)}000000${r.int(10, 99)}","elapsedWalTime":${(r.next() * 2).toFixed(3)}}`
        : `{"level":"info","ts":"${at}","logger":"postgres","msg":"record","logging_pod":"${pod.metadata.name}","record":{"log_time":"${at}","user_name":"app","process_id":"${r.int(100, 9999)}","error_severity":"LOG",${record}}}`
    )
  } else if (image.includes("postgres")) {
    return `${at} UTC [${r.int(100, 9999)}] LOG:  ${r.pick(["checkpoint starting: time", "checkpoint complete: wrote 412 buffers (2.5%)", "automatic vacuum of table \"payments.public.ledger_entries\"", "connection received: host=10.4.2.17 port=51544", "connection authorized: user=payments database=payments"])}`
  } else if (image.includes("elasticsearch")) {
    // ECS JSON, an exception's stack trace in one field.
    const trace = String.raw`,"error.type":"org.elasticsearch.transport.ConnectTransportException","error.stack_trace":"org.elasticsearch.transport.ConnectTransportException: connect_exception\n\tat org.elasticsearch.transport.TcpTransport.initiateConnection(TcpTransport.java:362)\n\tat org.elasticsearch.transport.TcpTransport.openConnection(TcpTransport.java:325)\nCaused by: java.net.ConnectException: Connection refused\n\t... 2 more\n"`
    return r.next() < 0.05
      ? `{"@timestamp":"${at}","log.level":"ERROR","message":"failed to connect to remote node"${trace}}`
      : `{"@timestamp":"${at}","log.level":"INFO","message":"${r.pick(["updating number_of_replicas to [1]", "creating index, cause [auto]", "completed snapshot lifecycle task"])}"}`
  } else if (image.includes("redis")) {
    return `1:M ${at} * ${r.pick(["Background saving started by pid 412", "DB saved on disk", "100 changes in 300 seconds. Saving...", "Background saving terminated with success"])}`
  } else if (image.includes("envoyproxy/envoy")) {
    const status = r.next() < 0.02 ? 503 : 200
    return `[${at}] "${r.pick(["GET", "GET", "POST"])} ${r.pick(PATHS)} HTTP/1.1" ${status} ${status === 503 ? "UF" : "-"} ${r.int(0, 900)} ${r.int(120, 48000)} ${r.int(2, 180)} ${r.int(1, 170)} "-" "Go-http-client/1.1" "${r.hash(8)}-${r.hash(4)}" "${pod.metadata.labels?.app ?? "app"}" "127.0.0.1:8080"`
  } else if (image.includes("prometheus-config-reloader")) {
    return (
      r.next() < 0.2
        ? `level=info ts=${at} caller=reloader.go:548 msg="Reload triggered" cfg_in=/etc/prometheus/config/prometheus.yaml.gz cfg_out=/etc/prometheus/config_out/prometheus.env.yaml watched_dirs=/etc/prometheus/rules/prometheus-k8s-rulefiles-0`
        : `level=info ts=${at} caller=reloader.go:420 msg="config unchanged, skipping reload" cfg_in=/etc/prometheus/config/prometheus.yaml.gz`
    )
  } else if (image.includes("nginx") || container.includes("web")) {
    const status = r.next() < 0.03 ? 502 : r.next() < 0.1 ? 304 : 200
    return `10.${r.int(0, 60)}.${r.int(0, 255)}.${r.int(2, 254)} - - [${at}] "GET ${r.pick(PATHS)} HTTP/2.0" ${status} ${r.int(120, 48000)} "-" "Mozilla/5.0" ${(r.next() * 0.3).toFixed(3)}`
  } else {
    const level = r.pick(LEVELS)
    const ms = r.int(2, 180)
    return `${at} {"level":"${level}","msg":"${level === "warn" ? "slow request" : "request completed"}","method":"${r.pick(["GET", "GET", "POST"])}","path":"${r.pick(PATHS)}","status":${level === "warn" ? 200 : r.pick([200, 200, 201, 204, 404])},"duration_ms":${level === "warn" ? ms * 20 : ms},"trace_id":"${r.hash(16)}"}`
  }
}
