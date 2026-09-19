import type { K8sObject } from "../types"
import { rng } from "./rand"

const PATHS = ["/", "/api/cart", "/api/products?page=2", "/api/checkout", "/healthz", "/static/app.3f9a1c.js", "/api/payments/intents", "/api/search?q=shoes"]
const LEVELS = ["info", "info", "info", "info", "debug", "warn"]

/** Plausible log lines for a pod's container, derived from its image. */
export function fakeLogs(pod: K8sObject, container: string, tail = 200): string[] {
  const r = rng(`${pod.metadata.uid}/${container}`)
  const c = pod.spec.containers.find((x: { name: string }) => x.name === container) ?? pod.spec.containers[0]
  const image: string = c?.image ?? ""
  const waiting = pod.status?.containerStatuses?.find((s: { name: string }) => s.name === container)?.state?.waiting?.reason
  const lines: string[] = []
  const now = Date.now()
  const n = Math.min(tail, 160)
  const ts = (i: number) => new Date(now - (n - i) * r.int(800, 9000)).toISOString()

  if (waiting === "ImagePullBackOff" || waiting === "ContainerCreating") return []
  if (waiting === "CrashLoopBackOff") {
    return [
      `${ts(0)} {"level":"info","msg":"starting ${container}","version":"${image.split(":")[1]}"}`,
      `${ts(1)} {"level":"info","msg":"loading configuration","source":"env"}`,
      `${ts(2)} {"level":"info","msg":"connecting to database","host":"payments-db.payments.svc.cluster.local:5432"}`,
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
  for (let i = 0; i < n; i++) {
    if (image.includes("postgres")) {
      lines.push(`${ts(i)} UTC [${r.int(100, 9999)}] LOG:  ${r.pick(["checkpoint starting: time", "checkpoint complete: wrote 412 buffers (2.5%)", "automatic vacuum of table \"payments.public.ledger_entries\"", "connection received: host=10.4.2.17 port=51544", "connection authorized: user=payments database=payments"])}`)
    } else if (image.includes("redis")) {
      lines.push(`1:M ${ts(i)} * ${r.pick(["Background saving started by pid 412", "DB saved on disk", "100 changes in 300 seconds. Saving...", "Background saving terminated with success"])}`)
    } else if (image.includes("nginx") || container.includes("web")) {
      const status = r.next() < 0.03 ? 502 : r.next() < 0.1 ? 304 : 200
      lines.push(`10.${r.int(0, 60)}.${r.int(0, 255)}.${r.int(2, 254)} - - [${ts(i)}] "GET ${r.pick(PATHS)} HTTP/2.0" ${status} ${r.int(120, 48000)} "-" "Mozilla/5.0" ${(r.next() * 0.3).toFixed(3)}`)
    } else {
      const level = r.pick(LEVELS)
      const ms = r.int(2, 180)
      lines.push(`${ts(i)} {"level":"${level}","msg":"${level === "warn" ? "slow request" : "request completed"}","method":"${r.pick(["GET", "GET", "POST"])}","path":"${r.pick(PATHS)}","status":${level === "warn" ? 200 : r.pick([200, 200, 201, 204, 404])},"duration_ms":${level === "warn" ? ms * 20 : ms},"trace_id":"${r.hash(16)}"}`)
    }
  }
  return lines
}
