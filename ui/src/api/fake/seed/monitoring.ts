// Monitoring on every cluster that runs the `monitoring` namespace: Prometheus
// Operator runs a Prometheus (`k8s`) and an Alertmanager (`main`), and
// grafana-operator a Grafana, all as custom resources. The platform ships the
// kube-prometheus rule groups and ServiceMonitors for its own components; teams
// keep their ServiceMonitors, PrometheusRules, AlertmanagerConfigs (routed to
// their own receivers), Grafana folders, dashboards and Grafana-managed alert
// rules in their namespaces. CloudNativePG creates a PodMonitor per Postgres
// cluster.
//
// Statuses aren't made up: which Prometheus or Alertmanager selects each
// resource follows from their label and namespace selectors, rules are parsed,
// secret references are resolved, and Grafana resources are matched to
// instances and folders by the small engine below, which the fake server runs
// again on every change. With the StatusForConfigurationResources feature gate,
// Prometheus Operator reports on each resource whether each server accepted it.
//
// What it finds follows from the seed. On staging, the payments team's rule
// group from the 3.9 branch has a PromQL typo (`[5min]`), so Prometheus loads
// none of it. The search team copied its Elasticsearch ServiceMonitor from the
// chart's README (`release: kube-prometheus-stack`), so no Prometheus picks it
// up and its Elasticsearch alerts can never fire. Its AlertmanagerConfig sends
// to a Slack webhook Secret nobody created. On prod-us, one Prometheus replica
// can't be scheduled while a node is NotReady. The storefront team's new
// checkout dashboard on prod-us doesn't allow cross-namespace import, so no
// Grafana takes it, and on staging the search team's new dashboard has the same
// title as the old one it replaces, in the same folder.

import type { K8sObject } from "../../types"
import { selectorToString } from "@/lib/k8s"
import { isPodReady, meta, ownerRef, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN } from "../rand"
import { isCnpg } from "./cnpg"
import { isPgo, PGO_NS, pgoLabel } from "./crunchy"
import { shortName, type ClusterSeed } from "./fleet"

export const MONITORING_NS = "monitoring"
export const PROM_GROUP = "monitoring.coreos.com"
export const GRAFANA_GROUP = "grafana.integreatly.org"
const API = `${PROM_GROUP}/v1`
const CONFIG_API = `${PROM_GROUP}/v1alpha1`
const GRAFANA_API = `${GRAFANA_GROUP}/v1beta1`

// ---------------------------------------------------------------- the engine

type Selector = { matchLabels?: Record<string, string>; matchExpressions?: { key: string; operator: string; values?: string[] }[] }
type SecretRef = { name?: string; key?: string } | undefined
type Condition = { type: string; status: string; reason?: string; message?: string; lastTransitionTime?: string; observedGeneration?: number }

export const isPrometheusOperator = (o: K8sObject) => o.apiVersion.startsWith(`${PROM_GROUP}/`)
export const isGrafanaOperator = (o: K8sObject) => o.apiVersion.startsWith(`${GRAFANA_GROUP}/`)
/** A Prometheus or an Alertmanager: runs a StatefulSet and selects configuration resources. */
export const isMonitoringServer = (o: K8sObject) => isPrometheusOperator(o) && (o.kind === "Prometheus" || o.kind === "Alertmanager")

/** Kubernetes selector semantics: `{}` selects everything, a missing selector nothing. */
export function selects(sel: Selector | null | undefined, labels: Record<string, string> = {}): boolean {
  if (!sel) return false
  return (
    Object.entries(sel.matchLabels ?? {}).every(([k, v]) => labels[k] === v) &&
    (sel.matchExpressions ?? []).every((e) =>
      e.operator === "In" ? (e.values ?? []).includes(labels[e.key]) : e.operator === "NotIn" ? !(e.values ?? []).includes(labels[e.key]) : e.operator === "Exists" ? e.key in labels : !(e.key in labels),
    )
  )
}

/** Which server loads each configuration kind, and the fields of its spec that select it. */
const SELECTED_BY: Record<string, { server: string; resource: string; selector: string; namespaceSelector: string }> = {
  ServiceMonitor: { server: "Prometheus", resource: "prometheuses", selector: "serviceMonitorSelector", namespaceSelector: "serviceMonitorNamespaceSelector" },
  PodMonitor: { server: "Prometheus", resource: "prometheuses", selector: "podMonitorSelector", namespaceSelector: "podMonitorNamespaceSelector" },
  PrometheusRule: { server: "Prometheus", resource: "prometheuses", selector: "ruleSelector", namespaceSelector: "ruleNamespaceSelector" },
  AlertmanagerConfig: { server: "Alertmanager", resource: "alertmanagers", selector: "alertmanagerConfigSelector", namespaceSelector: "alertmanagerConfigNamespaceSelector" },
}
export const isMonitoringConfig = (o: K8sObject) => isPrometheusOperator(o) && o.kind in SELECTED_BY

function selectedBy(obj: K8sObject, server: K8sObject, namespaces: K8sObject[]): boolean {
  const s = SELECTED_BY[obj.kind]
  const ns = obj.metadata.namespace
  // An Alertmanager always loads the AlertmanagerConfig it names as its global configuration.
  if (obj.kind === "AlertmanagerConfig" && ns === server.metadata.namespace && server.spec?.alertmanagerConfiguration?.name === obj.metadata.name) return true
  if (!selects(server.spec?.[s.selector], obj.metadata.labels)) return false
  const nsSelector = server.spec?.[s.namespaceSelector]
  // Without a namespace selector, a server only looks in its own namespace.
  if (!nsSelector) return ns === server.metadata.namespace
  return selects(nsSelector, namespaces.find((n) => n.metadata.name === ns)?.metadata.labels)
}

function secretProblem(ref: SecretRef, ns: string, secrets: K8sObject[]): string | undefined {
  if (!ref?.name) return undefined
  const s = secrets.find((x) => x.metadata.namespace === ns && x.metadata.name === ref.name)
  if (!s) return `unable to get secret "${ref.name}": secrets "${ref.name}" not found`
  if (ref.key && !(ref.key in (s.data ?? {})) && !(ref.key in (s.stringData ?? {}))) return `key "${ref.key}" in secret "${ref.name}" not found`
  return undefined
}

const DURATION = /^(\d+(ms|s|m|h|d|w|y))+$/

/**
 * The PromQL errors a typo usually makes: unbalanced parentheses and braces,
 * unterminated strings, and bad durations in ranges and subqueries. Returns
 * Prometheus's `line:col: parse error: …` or undefined.
 */
export function exprProblem(expr: string): string | undefined {
  const at = (i: number, msg: string) => `1:${i + 1}: parse error: ${msg}`
  if (!expr.trim()) return "1:1: parse error: no expression found in input"
  const open: { ch: string; i: number }[] = []
  const pairs: Record<string, string> = { ")": "(", "}": "{" }
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i]
    if (ch === '"' || ch === "'" || ch === "`") {
      const end = expr.indexOf(ch, i + 1)
      if (end < 0) return at(i, "unterminated quoted string")
      i = end
    } else if (ch === "[") {
      const end = expr.indexOf("]", i)
      if (end < 0) return at(i, "unclosed left bracket")
      let offset = i + 1
      for (const part of expr.slice(i + 1, end).split(":")) {
        const d = part.trim()
        if (d && !DURATION.test(d)) {
          const valid = d.match(/^(\d+(ms|s|m|h|d|w|y))*/)![0]
          return at(offset + part.indexOf(d), `bad number or duration syntax: "${d.slice(0, valid.length + 1)}"`)
        }
        offset += part.length + 1
      }
      i = end
    } else if (ch === "(" || ch === "{") {
      open.push({ ch, i })
    } else if (ch === ")" || ch === "}") {
      if (open.pop()?.ch !== pairs[ch]) return at(i, ch === ")" ? "unexpected right parenthesis ')'" : "unexpected right brace '}'")
    }
  }
  const last = open.pop()
  if (last) return at(last.i, last.ch === "(" ? "unclosed left parenthesis" : "unexpected end of input inside braces")
  return undefined
}

/** Why Prometheus won't load a rule group, in rulefmt's words. */
function ruleProblem(pr: K8sObject): string | undefined {
  for (const g of pr.spec?.groups ?? []) {
    for (const [i, r] of (g.rules ?? []).entries()) {
      const name = r.alert ?? r.record
      const where = `group "${g.name}", rule ${i + 1}${name ? `, "${name}"` : ""}`
      if (!!r.alert === !!r.record) return `${where}: one of 'record' or 'alert' must be set`
      const bad = exprProblem(String(r.expr ?? ""))
      if (bad) return `${where}: could not parse expression: ${bad}`
      if (r.for && !DURATION.test(String(r.for))) return `${where}: not a valid duration string: "${r.for}"`
      if (r.record && r.for) return `${where}: invalid field 'for' in recording rule`
    }
  }
  return undefined
}

function monitorProblem(m: K8sObject, secrets: K8sObject[]): string | undefined {
  const field = m.kind === "ServiceMonitor" ? "endpoints" : "podMetricsEndpoints"
  for (const [i, e] of (m.spec?.[field] ?? []).entries()) {
    const refs: [string, SecretRef][] = [
      ["basic auth username", e.basicAuth?.username],
      ["basic auth password", e.basicAuth?.password],
      ["authorization credentials", e.authorization?.credentials],
      ["bearer token", e.bearerTokenSecret],
    ]
    for (const [what, ref] of refs) {
      const p = secretProblem(ref, m.metadata.namespace!, secrets)
      if (p) return `${field}[${i}]: failed to get ${what}: ${p}`
    }
  }
  return undefined
}

type Receiver = { name: string; slackConfigs?: { apiURL?: SecretRef }[]; pagerdutyConfigs?: { routingKey?: SecretRef; serviceKey?: SecretRef }[]; webhookConfigs?: { urlSecret?: SecretRef }[] }

function configProblem(amc: K8sObject, secrets: K8sObject[]): string | undefined {
  const receivers: Receiver[] = amc.spec?.receivers ?? []
  const names = new Set(receivers.map((r) => r.name))
  for (const route of [amc.spec?.route, ...(amc.spec?.route?.routes ?? [])]) {
    if (route?.receiver && !names.has(route.receiver)) return `undefined receiver "${route.receiver}" used in route`
  }
  for (const r of receivers) {
    const refs: [string, SecretRef][] = [
      ...(r.slackConfigs ?? []).map((c): [string, SecretRef] => ["Slack API URL", c.apiURL]),
      ...(r.pagerdutyConfigs ?? []).flatMap((c): [string, SecretRef][] => [["PagerDuty routing key", c.routingKey], ["PagerDuty service key", c.serviceKey]]),
      ...(r.webhookConfigs ?? []).map((c): [string, SecretRef] => ["webhook URL", c.urlSecret]),
    ]
    for (const [what, ref] of refs) {
      const p = secretProblem(ref, amc.metadata.namespace!, secrets)
      if (p) return `receiver "${r.name}": failed to get ${what}: ${p}`
    }
  }
  return undefined
}

/**
 * Prometheus Operator, for every ServiceMonitor, PodMonitor, PrometheusRule
 * and AlertmanagerConfig in `objs`: which servers select it and whether they
 * accepted it, in `status.bindings`. A resource no server selects has none.
 * `at` stamps a condition that changed. Returns the resources it changed.
 */
export function bindMonitoring(objs: K8sObject[], at: (o: K8sObject) => string): K8sObject[] {
  const namespaces = objs.filter((o) => o.kind === "Namespace")
  const secrets = objs.filter((o) => o.kind === "Secret")
  const servers = objs.filter(isMonitoringServer)
  const changed: K8sObject[] = []
  for (const o of objs.filter(isMonitoringConfig)) {
    const s = SELECTED_BY[o.kind]
    const problem = o.kind === "PrometheusRule" ? ruleProblem(o) : o.kind === "AlertmanagerConfig" ? configProblem(o, secrets) : monitorProblem(o, secrets)
    const status = problem ? "False" : "True"
    const before: { name: string; namespace: string; conditions: Condition[] }[] = o.status?.bindings ?? []
    const bindings = servers
      .filter((p) => p.kind === s.server && selectedBy(o, p, namespaces))
      .map((p) => {
        const was = before.find((b) => b.name === p.metadata.name && b.namespace === p.metadata.namespace)?.conditions.find((c) => c.type === "Accepted")
        return {
          group: PROM_GROUP,
          resource: s.resource,
          name: p.metadata.name,
          namespace: p.metadata.namespace,
          conditions: [
            {
              type: "Accepted",
              status,
              reason: problem ? "InvalidConfiguration" : "",
              message: problem ?? "",
              observedGeneration: o.metadata.generation ?? 1,
              lastTransitionTime: was?.status === status ? was.lastTransitionTime : at(o),
            },
          ],
        }
      })
    const next = bindings.length ? { bindings } : {}
    if (JSON.stringify(next) !== JSON.stringify(o.status ?? {})) {
      o.status = next
      changed.push(o)
    }
  }
  return changed
}

/** Why a pod the operator runs isn't ready, as it puts it in the Available condition. */
function notReady(p: K8sObject): string {
  const unscheduled = p.status?.conditions?.find((c: Condition) => c.type === "PodScheduled" && c.status === "False")
  if (unscheduled) return unscheduled.message
  const waiting = p.status?.containerStatuses?.filter((c: { state?: { waiting?: unknown } }) => c.state?.waiting).map((c: { name: string }) => c.name)
  return waiting?.length ? `containers with incomplete status: [${waiting.join(" ")}]` : "pod is not ready"
}

/**
 * A Prometheus's or Alertmanager's status, from its StatefulSet's pods, as
 * Prometheus Operator reports it: `selector` is its pods' (the scale
 * subresource's `labelSelectorPath`).
 */
export function serverStatus(cr: K8sObject, sts: K8sObject | undefined, pods: K8sObject[], at: string): Record<string, unknown> {
  const want = cr.spec?.replicas ?? 1
  const available = pods.filter(isPodReady).length
  const status = available >= want ? "True" : available === 0 ? "False" : "Degraded"
  const prefix = cr.kind === "Prometheus" ? "shard 0: " : ""
  const message = pods.filter((p) => !isPodReady(p)).map((p) => `${prefix}pod ${p.metadata.name}: ${notReady(p)}`).join("\n")
  const prev: Condition[] = cr.status?.conditions ?? []
  const since = (type: string, s: string) => (prev.find((c) => c.type === type && c.status === s)?.lastTransitionTime ?? at)
  const counts = { replicas: pods.length, updatedReplicas: pods.length, availableReplicas: available, unavailableReplicas: pods.length - available }
  const selector = selectorToString(sts?.spec?.selector?.matchLabels)
  return {
    paused: cr.spec?.paused === true,
    ...counts,
    ...(selector ? { selector } : {}),
    ...(cr.kind === "Prometheus" ? { shards: 1, shardStatuses: [{ shardID: "0", ...counts }] } : {}),
    conditions: [
      { type: "Available", status, reason: status === "True" ? "" : status === "False" ? "NoPodReady" : "SomePodsNotReady", message, observedGeneration: cr.metadata.generation ?? 1, lastTransitionTime: since("Available", status) },
      { type: "Reconciled", status: "True", reason: "", message: "", observedGeneration: cr.metadata.generation ?? 1, lastTransitionTime: since("Reconciled", "True") },
    ],
  }
}

/** How grafana-operator reports each kind it applies to Grafana instances. */
const SYNCED: Record<string, { condition: string; noun: string; list?: "folders" | "datasources" | "dashboards" }> = {
  GrafanaFolder: { condition: "FolderSynchronized", noun: "Folder", list: "folders" },
  GrafanaDatasource: { condition: "DatasourceSynchronized", noun: "Datasource", list: "datasources" },
  GrafanaDashboard: { condition: "DashboardSynchronized", noun: "Dashboard", list: "dashboards" },
  GrafanaAlertRuleGroup: { condition: "AlertGroupSynchronized", noun: "Alert rule group" },
}
export const isGrafanaResource = (o: K8sObject) => isGrafanaOperator(o) && o.kind in SYNCED

/** Dashboards the fake's grafana.com knows, by id. */
const GRAFANA_COM: Record<number, string> = {
  1860: "Node Exporter Full",
  3662: "Prometheus 2.0 Overview",
  9578: "Alertmanager",
  15757: "Kubernetes / Views / Global",
  15758: "Kubernetes / Views / Namespaces",
  15760: "Kubernetes / Views / Pods",
  20417: "CloudNativePG",
  20842: "Cert-manager-Kubernetes",
}
/** And the dashboards it can download, by URL. */
const DASHBOARD_URLS: Record<string, string> = {
  "https://raw.githubusercontent.com/kubernetes/ingress-nginx/main/deploy/grafana/dashboards/nginx.json": "NGINX Ingress controller",
  "https://raw.githubusercontent.com/fluxcd/flux2-monitoring-example/main/monitoring/configs/dashboards/control-plane.json": "Flux Control Plane",
  "https://raw.githubusercontent.com/fluxcd/flux2-monitoring-example/main/monitoring/configs/dashboards/cluster.json": "Flux Cluster Stats",
}

function dashboardModel(d: K8sObject): { title?: string; uid?: string; error?: string } {
  if (d.spec?.json) {
    try {
      const j = JSON.parse(d.spec.json)
      return { title: j.title, uid: j.uid }
    } catch (e) {
      return { error: `failed to parse dashboard json: ${(e as Error).message}` }
    }
  }
  if (d.spec?.grafanaCom) {
    const title = GRAFANA_COM[d.spec.grafanaCom.id]
    return title ? { title } : { error: `failed to fetch dashboard ${d.spec.grafanaCom.id} from grafana.com: 404 Not Found` }
  }
  if (d.spec?.url) {
    const title = DASHBOARD_URLS[d.spec.url]
    return title ? { title } : { error: `failed to fetch dashboard from ${d.spec.url}: 404 Not Found` }
  }
  return { error: "no dashboard source: set json, url or grafanaCom" }
}

const NAME_EXISTS = '[POST /dashboards/db][412] postDashboardPreconditionFailed {"message":"A dashboard with the same name in the folder already exists","status":"name-exists"}'

/**
 * grafana-operator: applies every folder, datasource, dashboard and alert
 * rule group in `objs` to the Grafana instances its `instanceSelector`
 * matches (in its own namespace, or any with `allowCrossNamespaceImport`),
 * oldest first, and lists what each instance has. A folderRef must name a
 * folder on that instance; a dashboard can't take a title another dashboard
 * already has in its folder. Returns the objects it changed.
 */
export function syncGrafana(objs: K8sObject[], at: (o: K8sObject) => string): K8sObject[] {
  const grafanas = objs.filter((o) => o.kind === "Grafana" && isGrafanaOperator(o))
  const lists = new Map(grafanas.map((g) => [g, { folders: [] as string[], datasources: [] as string[], dashboards: [] as string[] }]))
  const folders = new Set<string>()
  const titles = new Set<string>()
  const oldestFirst = (a: K8sObject, b: K8sObject) => a.metadata.creationTimestamp!.localeCompare(b.metadata.creationTimestamp!) || a.metadata.name.localeCompare(b.metadata.name)
  const changed: K8sObject[] = []
  for (const [kind, { condition, noun, list }] of Object.entries(SYNCED)) {
    for (const o of objs.filter((x) => x.kind === kind && isGrafanaOperator(x)).sort(oldestFirst)) {
      const ns = o.metadata.namespace!
      const instances = grafanas.filter((g) => selects(o.spec?.instanceSelector, g.metadata.labels) && (g.metadata.namespace === ns || o.spec?.allowCrossNamespaceImport === true))
      const model = kind === "GrafanaDashboard" ? dashboardModel(o) : {}
      const folderRef: string | undefined = o.spec?.folderRef
      const uid = o.spec?.uid ?? model.uid ?? o.metadata.uid
      const errors = instances.flatMap((g) => {
        const instance = `${g.metadata.namespace}/${g.metadata.name}`
        let error = model.error
        if (!error && folderRef && !folders.has(`${instance}|${ns}/${folderRef}`)) error = `GrafanaFolder.${GRAFANA_GROUP} "${folderRef}" not found`
        if (!error && kind === "GrafanaAlertRuleGroup" && !folderRef && !o.spec?.folderUID) error = "one of folderRef or folderUID must be set"
        if (!error && kind === "GrafanaDashboard") {
          const key = `${instance}|${folderRef ?? o.spec?.folder ?? ""}|${model.title}`
          if (titles.has(key)) error = NAME_EXISTS
          else titles.add(key)
        }
        if (error) return [`- ${instance}: ${error}`]
        if (kind === "GrafanaFolder") folders.add(`${instance}|${ns}/${o.metadata.name}`)
        if (list) lists.get(g)![list].push(`${ns}/${o.metadata.name}/${uid}`)
        return []
      })
      const cond: Condition = !instances.length
        ? { type: "NoMatchingInstance", status: "True", reason: "EmptyAPIReply", message: "No instances found matching the instanceSelector" }
        : errors.length
          ? { type: condition, status: "False", reason: "ApplyFailed", message: `${noun} failed to be applied for ${errors.length} out of ${instances.length} instances. Errors:\n${errors.join("\n")}` }
          : { type: condition, status: "True", reason: "ApplySuccessful", message: `${noun} was successfully applied to ${instances.length} instances` }
      const was: Condition | undefined = o.status?.conditions?.find((c: Condition) => c.type === cond.type)
      const same = was?.status === cond.status && was?.message === cond.message
      const next = {
        ...(list === "dashboards" || list === "datasources" ? { uid } : {}),
        lastResync: same ? (o.status?.lastResync ?? at(o)) : at(o),
        conditions: [{ ...cond, observedGeneration: o.metadata.generation ?? 1, lastTransitionTime: same || was?.status === cond.status ? (was?.lastTransitionTime ?? at(o)) : at(o) }],
      }
      if (JSON.stringify(next) !== JSON.stringify(o.status ?? {})) {
        o.status = next
        changed.push(o)
      }
    }
  }
  for (const [g, l] of lists) {
    const next = { stage: "complete", stageStatus: "success", ...g.status, version: g.spec?.version, adminUrl: `http://${g.metadata.name}-service.${g.metadata.namespace}:3000`, ...l }
    if (JSON.stringify(next) !== JSON.stringify(g.status ?? {})) {
      g.status = next
      changed.push(g)
    }
  }
  return changed
}

// ---------------------------------------------------------------- the seed

type Rule = { alert?: string; record?: string; expr: string; for?: string; labels?: Record<string, string>; annotations?: Record<string, string> }

const RUNBOOKS = "https://runbooks.prometheus-operator.dev/runbooks"
const KSM = 'job="kube-state-metrics"'

function alert(name: string, expr: string, o: { for?: string; severity: string; summary: string; description?: string; runbook?: string }): Rule {
  return {
    alert: name,
    expr,
    ...(o.for ? { for: o.for } : {}),
    labels: { severity: o.severity },
    annotations: { summary: o.summary, ...(o.description ? { description: o.description } : {}), ...(o.runbook ? { runbook_url: o.runbook } : {}) },
  }
}
/** A kube-prometheus alert, with its runbook. */
const kube = (area: string, name: string, expr: string, o: { for?: string; severity: string; summary: string }) => alert(name, expr, { ...o, runbook: `${RUNBOOKS}/${area}/${name.toLowerCase()}` })

/** The kube-prometheus rule groups, one PrometheusRule each, as kube-prometheus-stack ships them. */
const PLATFORM_RULES: [string, Rule[]][] = [
  [
    "kubernetes-apps",
    [
      kube("kubernetes", "KubePodCrashLooping", `max_over_time(kube_pod_container_status_waiting_reason{reason="CrashLoopBackOff", ${KSM}}[5m]) >= 1`, { for: "15m", severity: "warning", summary: "Pod is crash looping." }),
      kube("kubernetes", "KubePodNotReady", `sum by (namespace, pod, cluster) (max by (namespace, pod, cluster) (kube_pod_status_phase{${KSM}, phase=~"Pending|Unknown|Failed"}) * on (namespace, pod, cluster) group_left (owner_kind) topk by (namespace, pod, cluster) (1, max by (namespace, pod, owner_kind, cluster) (kube_pod_owner{owner_kind!="Job"}))) > 0`, { for: "15m", severity: "warning", summary: "Pod has been in a non-ready state for more than 15 minutes." }),
      kube("kubernetes", "KubeDeploymentReplicasMismatch", `kube_deployment_spec_replicas{${KSM}} > kube_deployment_status_replicas_available{${KSM}} and changes(kube_deployment_status_replicas_updated{${KSM}}[10m]) == 0`, { for: "15m", severity: "warning", summary: "Deployment has not matched the expected number of replicas." }),
      kube("kubernetes", "KubeStatefulSetReplicasMismatch", `kube_statefulset_status_replicas_ready{${KSM}} != kube_statefulset_status_replicas{${KSM}} and changes(kube_statefulset_status_replicas_updated{${KSM}}[10m]) == 0`, { for: "15m", severity: "warning", summary: "StatefulSet has not matched the expected number of replicas." }),
      kube("kubernetes", "KubeDaemonSetRolloutStuck", `kube_daemonset_status_number_ready{${KSM}} != kube_daemonset_status_desired_number_scheduled{${KSM}}`, { for: "15m", severity: "warning", summary: "DaemonSet rollout is stuck." }),
      kube("kubernetes", "KubeJobFailed", `kube_job_failed{${KSM}} > 0`, { for: "15m", severity: "warning", summary: "Job failed to complete." }),
    ],
  ],
  [
    "kubernetes-resources",
    [
      kube("kubernetes", "KubeCPUOvercommit", `sum by (cluster) (namespace_cpu:kube_pod_container_resource_requests:sum{}) - (sum by (cluster) (kube_node_status_allocatable{${KSM}, resource="cpu"}) - max by (cluster) (kube_node_status_allocatable{${KSM}, resource="cpu"})) > 0`, { for: "10m", severity: "warning", summary: "Cluster has overcommitted CPU resource requests." }),
      kube("kubernetes", "KubeMemoryOvercommit", `sum by (cluster) (namespace_memory:kube_pod_container_resource_requests:sum{}) - (sum by (cluster) (kube_node_status_allocatable{${KSM}, resource="memory"}) - max by (cluster) (kube_node_status_allocatable{${KSM}, resource="memory"})) > 0`, { for: "10m", severity: "warning", summary: "Cluster has overcommitted memory resource requests." }),
      kube("kubernetes", "KubeQuotaAlmostFull", `kube_resourcequota{${KSM}, type="used"} / ignoring (instance, job, type) (kube_resourcequota{${KSM}, type="hard"} > 0) > 0.9 < 1`, { for: "15m", severity: "info", summary: "Namespace quota is going to be full." }),
      kube("kubernetes", "CPUThrottlingHigh", `sum without (id, metrics_path, name, image, endpoint, job, node) (increase(container_cpu_cfs_throttled_periods_total{container!="", job="kubelet", metrics_path="/metrics/cadvisor"}[5m])) / on (cluster, namespace, pod, container, instance) group_left sum without (id, metrics_path, name, image, endpoint, job, node) (increase(container_cpu_cfs_periods_total{job="kubelet", metrics_path="/metrics/cadvisor"}[5m])) > (25 / 100)`, { for: "15m", severity: "info", summary: "Processes experience elevated CPU throttling." }),
    ],
  ],
  [
    "kubernetes-storage",
    [
      kube("kubernetes", "KubePersistentVolumeFillingUp", `kubelet_volume_stats_available_bytes{job="kubelet", metrics_path="/metrics"} / kubelet_volume_stats_capacity_bytes{job="kubelet", metrics_path="/metrics"} < 0.03 and kubelet_volume_stats_used_bytes{job="kubelet", metrics_path="/metrics"} > 0`, { for: "1m", severity: "critical", summary: "PersistentVolume is filling up." }),
      kube("kubernetes", "KubePersistentVolumeErrors", `kube_persistentvolume_status_phase{phase=~"Failed|Pending", ${KSM}} > 0`, { for: "5m", severity: "critical", summary: "PersistentVolume is having issues with provisioning." }),
    ],
  ],
  [
    "kubernetes-system",
    [
      kube("kubernetes", "KubeNodeNotReady", `kube_node_status_condition{${KSM}, condition="Ready", status="true"} == 0`, { for: "15m", severity: "warning", summary: "Node is not ready." }),
      kube("kubernetes", "KubeNodeUnreachable", `(kube_node_spec_taint{${KSM}, key="node.kubernetes.io/unreachable", effect="NoSchedule"} unless ignoring (key, value) kube_node_spec_taint{${KSM}, key=~"ToBeDeletedByClusterAutoscaler|cloud.google.com/impending-node-termination|aws-node-termination-handler/spot-itn"}) == 1`, { for: "15m", severity: "warning", summary: "Node is unreachable." }),
      kube("kubernetes", "KubeletTooManyPods", `count by (cluster, node) ((kube_pod_status_phase{${KSM}, phase="Running"} == 1) * on (instance, pod, namespace, cluster) group_left (node) topk by (instance, pod, namespace, cluster) (1, kube_pod_info{${KSM}})) / max by (cluster, node) (kube_node_status_capacity{${KSM}, resource="pods"} != 1) > 0.95`, { for: "15m", severity: "info", summary: "Kubelet is running at capacity." }),
      kube("kubernetes", "KubeVersionMismatch", `count by (cluster) (count by (git_version, cluster) (label_replace(kubernetes_build_info{job!~"kube-dns|coredns"}, "git_version", "$1", "git_version", "(v[0-9]*.[0-9]*).*"))) > 1`, { for: "15m", severity: "warning", summary: "Different semantic versions of Kubernetes components running." }),
    ],
  ],
  [
    "node-exporter",
    [
      kube("node", "NodeFilesystemAlmostOutOfSpace", `(node_filesystem_avail_bytes{job="node-exporter", fstype!="", mountpoint!=""} / node_filesystem_size_bytes{job="node-exporter", fstype!="", mountpoint!=""} * 100 < 5 and node_filesystem_readonly{job="node-exporter", fstype!="", mountpoint!=""} == 0)`, { for: "30m", severity: "warning", summary: "Filesystem has less than 5% space left." }),
      kube("node", "NodeHighNumberConntrackEntriesUsed", `(node_nf_conntrack_entries{job="node-exporter"} / node_nf_conntrack_entries_limit) > 0.75`, { severity: "warning", summary: "Number of conntrack are getting close to the limit." }),
      kube("node", "NodeClockNotSynchronising", `min_over_time(node_timex_sync_status{job="node-exporter"}[5m]) == 0 and node_timex_maxerror_seconds{job="node-exporter"} >= 16`, { for: "10m", severity: "warning", summary: "Clock not synchronising." }),
    ],
  ],
  [
    "prometheus",
    [
      kube("prometheus", "PrometheusBadConfig", `max_over_time(prometheus_config_last_reload_successful{job="prometheus-k8s", namespace="monitoring"}[5m]) == 0`, { for: "10m", severity: "critical", summary: "Failed Prometheus configuration reload." }),
      kube("prometheus", "PrometheusRuleFailures", `increase(prometheus_rule_evaluation_failures_total{job="prometheus-k8s", namespace="monitoring"}[5m]) > 0`, { for: "15m", severity: "critical", summary: "Prometheus is failing rule evaluations." }),
      kube("prometheus", "PrometheusNotConnectedToAlertmanagers", `max_over_time(prometheus_notifications_alertmanagers_discovered{job="prometheus-k8s", namespace="monitoring"}[5m]) < 1`, { for: "10m", severity: "warning", summary: "Prometheus is not connected to any Alertmanagers." }),
    ],
  ],
  [
    "alertmanager",
    [
      kube("alertmanager", "AlertmanagerFailedReload", `max_over_time(alertmanager_config_last_reload_successful{job="alertmanager-main", namespace="monitoring"}[5m]) == 0`, { for: "10m", severity: "critical", summary: "Reloading an Alertmanager configuration has failed." }),
      kube("alertmanager", "AlertmanagerFailedToSendAlerts", `(rate(alertmanager_notifications_failed_total{job="alertmanager-main", namespace="monitoring"}[5m]) / ignoring (reason) rate(alertmanager_notifications_total{job="alertmanager-main", namespace="monitoring"}[5m])) > 0.01`, { for: "5m", severity: "warning", summary: "An Alertmanager instance failed to send notifications." }),
    ],
  ],
  [
    "general",
    [
      kube("general", "Watchdog", "vector(1)", { severity: "none", summary: "An alert that should always be firing to certify that Alertmanager is working properly." }),
      kube("general", "InfoInhibitor", `ALERTS{severity="info"} == 1 unless on (namespace) ALERTS{alertname!="InfoInhibitor", severity=~"warning|critical", alertstate="firing"} == 1`, { severity: "none", summary: "Info-level alert inhibition." }),
    ],
  ],
]

const GRAFANA_VERSION = "12.1.1"
/** Grafana instances carry this label; everything applied to them selects it. */
const INSTANCE = { matchLabels: { dashboards: "grafana" } }

function dashboardJson(title: string, uid: string, tag: string, panels: [string, string][]): string {
  return JSON.stringify(
    {
      title,
      uid,
      tags: [tag],
      timezone: "browser",
      schemaVersion: 41,
      panels: panels.map(([t, expr], i) => ({ id: i + 1, type: "timeseries", title: t, gridPos: { x: (i % 2) * 12, y: Math.floor(i / 2) * 8, w: 12, h: 8 }, targets: [{ refId: "A", expr }] })),
    },
    null,
    2,
  )
}

export function monitoringObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  const has = (ns: string) => c.namespaces.some((n) => n.name === ns)
  if (!has(MONITORING_NS)) return []
  const r = ctx.r
  const out: K8sObject[] = []
  const short = shortName(c.name)
  const prod = c.spec.environment === "production"
  const age = Math.max(2, c.ageDays - 2) * DAY
  const teamAge = () => r.int(20, Math.max(21, c.ageDays - 5)) * DAY
  /** When a status last changed, where it isn't when the object was created. */
  const since = new Map<K8sObject, string>()
  const ageOf = (o: K8sObject) => Date.now() - new Date(o.metadata.creationTimestamp!).getTime()
  const workload = (name: string) => objs.find((o) => ["StatefulSet", "Deployment"].includes(o.kind) && o.metadata.namespace === MONITORING_NS && o.metadata.name === name)
  const owned = (o: K8sObject | undefined) => objs.filter((p) => p.kind === "Pod" && p.metadata.ownerReferences?.some((x) => x.uid === o?.metadata.uid))

  // ---------------------------------------------------------------- servers

  // The operator created the StatefulSets and the Grafana Deployment: they're owned by their resources.
  const promSts = workload("prometheus-k8s")
  const prometheus: K8sObject = {
    apiVersion: API,
    kind: "Prometheus",
    metadata: meta(ctx, "k8s", MONITORING_NS, promSts ? ageOf(promSts) + MIN : age, { labels: { release: "prometheus" } }),
    spec: {
      version: "v3.5.0",
      image: "quay.io/prometheus/prometheus:v3.5.0",
      replicas: promSts?.spec.replicas ?? 1,
      shards: 1,
      retention: prod ? "15d" : "7d",
      retentionSize: prod ? "180GB" : "45GB",
      scrapeInterval: "30s",
      evaluationInterval: "30s",
      externalLabels: { cluster: c.name, environment: c.spec.environment },
      serviceAccountName: "prometheus-k8s",
      // ServiceMonitors and rules need the release label; PodMonitors don't, so CloudNativePG's are picked up.
      serviceMonitorSelector: { matchLabels: { release: "prometheus" } },
      serviceMonitorNamespaceSelector: {},
      podMonitorSelector: {},
      podMonitorNamespaceSelector: {},
      ruleSelector: { matchLabels: { release: "prometheus" } },
      ruleNamespaceSelector: {},
      alerting: { alertmanagers: [{ namespace: MONITORING_NS, name: "alertmanager-main", port: "http", apiVersion: "v2" }] },
      resources: { requests: { cpu: "1", memory: "4Gi" }, limits: { memory: "4Gi" } },
      storage: { volumeClaimTemplate: { spec: { storageClassName: ctx.storageClass, resources: { requests: { storage: promSts?.spec.volumeClaimTemplates?.[0]?.spec.resources.requests.storage ?? "50Gi" } } } } },
      securityContext: { runAsNonRoot: true, runAsUser: 1000, fsGroup: 2000 },
    },
  }
  const amSts = workload("alertmanager-main")
  const alertmanager: K8sObject = {
    apiVersion: API,
    kind: "Alertmanager",
    metadata: meta(ctx, "main", MONITORING_NS, amSts ? ageOf(amSts) + MIN : age, { labels: { release: "prometheus" } }),
    spec: {
      version: "v0.28.1",
      image: "quay.io/prometheus/alertmanager:v0.28.1",
      replicas: amSts?.spec.replicas ?? 1,
      retention: "120h",
      alertmanagerConfiguration: { name: "platform" },
      // Every namespace's AlertmanagerConfigs, each only for alerts from its own namespace.
      alertmanagerConfigSelector: {},
      alertmanagerConfigNamespaceSelector: {},
      alertmanagerConfigMatcherStrategy: { type: "OnNamespace" },
      externalUrl: `https://alertmanager.${short}.acme.io`,
      storage: { volumeClaimTemplate: { spec: { storageClassName: ctx.storageClass, resources: { requests: { storage: "5Gi" } } } } },
    },
  }
  out.push(prometheus, alertmanager)
  for (const [sts, owner] of [[promSts, prometheus], [amSts, alertmanager]] as const) {
    if (!sts) continue
    sts.metadata.ownerReferences = [ownerRef(owner)]
    sts.metadata.labels = { ...sts.metadata.labels, "app.kubernetes.io/managed-by": "prometheus-operator", [owner.kind.toLowerCase()]: owner.metadata.name }
    const pods = owned(sts)
    const firstBroken = pods.filter((p) => !isPodReady(p)).map((p) => p.metadata.creationTimestamp!).sort()[0]
    owner.status = serverStatus(owner, sts, pods, firstBroken ?? owner.metadata.creationTimestamp!)
  }

  // ---------------------------------------------------------------- scrape targets

  const smon = (name: string, ns: string, ageMs: number, spec: Record<string, unknown>, labels: Record<string, string> = { release: "prometheus" }): K8sObject => ({
    apiVersion: API,
    kind: "ServiceMonitor",
    metadata: meta(ctx, name, ns, ageMs, { labels }),
    spec,
  })
  const http = (o: Record<string, unknown> = {}) => [{ port: "http", path: "/metrics", interval: "30s", ...o }]
  out.push(
    smon("prometheus-k8s", MONITORING_NS, age, { selector: { matchLabels: { app: "prometheus-k8s" } }, endpoints: http() }),
    smon("alertmanager-main", MONITORING_NS, age, { selector: { matchLabels: { app: "alertmanager-main" } }, endpoints: http() }),
    smon("prometheus-operator", MONITORING_NS, age, { selector: { matchLabels: { app: "prometheus-operator" } }, endpoints: http() }),
    smon("kube-state-metrics", MONITORING_NS, age, { selector: { matchLabels: { app: "kube-state-metrics" } }, endpoints: http({ honorLabels: true }) }),
    smon("node-exporter", MONITORING_NS, age, {
      selector: { matchLabels: { app: "node-exporter" } },
      endpoints: http({ interval: "15s", relabelings: [{ action: "replace", sourceLabels: ["__meta_kubernetes_pod_node_name"], targetLabel: "instance" }] }),
    }),
    smon("grafana", MONITORING_NS, age, { selector: { matchLabels: { app: "grafana-deployment" } }, endpoints: http() }),
    smon("kubelet", MONITORING_NS, age, {
      jobLabel: "k8s-app",
      namespaceSelector: { matchNames: ["kube-system"] },
      selector: { matchLabels: { "app.kubernetes.io/name": "kubelet" } },
      endpoints: [
        { port: "https-metrics", scheme: "https", honorLabels: true, bearerTokenFile: "/var/run/secrets/kubernetes.io/serviceaccount/token", tlsConfig: { insecureSkipVerify: true } },
        { port: "https-metrics", path: "/metrics/cadvisor", scheme: "https", honorLabels: true, bearerTokenFile: "/var/run/secrets/kubernetes.io/serviceaccount/token", tlsConfig: { insecureSkipVerify: true } },
      ],
    }),
  )
  if (has("ingress-nginx")) out.push(smon("ingress-nginx-controller", "ingress-nginx", age, { selector: { matchLabels: { app: "ingress-nginx-controller" } }, endpoints: http() }))
  if (has("cert-manager")) out.push(smon("cert-manager", "cert-manager", age, { selector: { matchLabels: { app: "cert-manager" } }, endpoints: http({ interval: "60s" }) }))
  if (objs.some((o) => o.kind === "Deployment" && o.metadata.name === "karpenter")) out.push(smon("karpenter", "kube-system", age, { selector: { matchLabels: { app: "karpenter" } }, endpoints: http() }))
  if (objs.some((o) => o.kind === "Deployment" && o.metadata.name === "sealed-secrets-controller")) out.push(smon("sealed-secrets-controller", "kube-system", age, { selector: { matchLabels: { app: "sealed-secrets-controller" } }, endpoints: http({ honorLabels: true }) }))
  // KEDA's chart leaves honorLabels off, so its own `namespace` label arrives as `exported_namespace`.
  if (has("keda")) out.push(smon("keda-operator", "keda", age, { selector: { matchLabels: { app: "keda-operator" } }, endpoints: http() }))
  if (has("search")) {
    // Copied from the chart's README: kube-prometheus-stack's default release label, not the platform's.
    out.push(smon("elasticsearch", "search", teamAge(), { selector: { matchLabels: { app: "elasticsearch" } }, endpoints: http({ path: "/_prometheus/metrics" }) }, { app: "elasticsearch", team: "team-search", release: "kube-prometheus-stack" }))
  }
  if (has("flux-system")) {
    out.push({
      apiVersion: API,
      kind: "PodMonitor",
      metadata: meta(ctx, "flux-system", "flux-system", age, { labels: { "app.kubernetes.io/part-of": "flux" } }),
      spec: {
        namespaceSelector: { matchNames: ["flux-system"] },
        selector: { matchExpressions: [{ key: "app", operator: "In", values: ["helm-controller", "source-controller", "kustomize-controller", "notification-controller"] }] },
        podMetricsEndpoints: [{ port: "http-prom", relabelings: [{ sourceLabels: ["__meta_kubernetes_pod_phase"], action: "keep", regex: "Running" }] }],
      },
    })
  }
  // CloudNativePG creates one for every cluster with `monitoring.enablePodMonitor`.
  for (const pg of objs.filter((o) => isCnpg(o) && o.kind === "Cluster" && o.spec?.monitoring?.enablePodMonitor)) {
    const name = pg.metadata.name
    out.push({
      apiVersion: API,
      kind: "PodMonitor",
      metadata: meta(ctx, name, pg.metadata.namespace, ageOf(pg) - MIN, { labels: { "cnpg.io/cluster": name }, ownerReferences: [ownerRef(pg)] }),
      spec: { selector: { matchLabels: { "cnpg.io/cluster": name, "cnpg.io/podRole": "instance" } }, podMetricsEndpoints: [{ port: "metrics" }] },
    })
  }

  // PGO creates none: the platform team scrapes every exporter it runs, from its namespace.
  if (objs.some((o) => isPgo(o) && o.kind === "PostgresCluster" && o.spec?.monitoring?.pgmonitor?.exporter)) {
    out.push({
      apiVersion: API,
      kind: "PodMonitor",
      metadata: meta(ctx, "crunchy-postgres-exporter", PGO_NS, age, { labels: { "app.kubernetes.io/part-of": "postgres-operator" } }),
      spec: {
        namespaceSelector: { any: true },
        selector: { matchLabels: { [pgoLabel("crunchy-postgres-exporter")]: "true" } },
        podMetricsEndpoints: [{ port: "exporter" }],
      },
    })
  }

  // ---------------------------------------------------------------- rules

  const rules = (name: string, ns: string, ageMs: number, group: string, list: Rule[], labels: Record<string, string> = {}): K8sObject => ({
    apiVersion: API,
    kind: "PrometheusRule",
    metadata: meta(ctx, name, ns, ageMs, { labels: { release: "prometheus", ...labels } }),
    spec: { groups: [{ name: group, rules: list }] },
  })
  for (const [group, list] of PLATFORM_RULES) out.push(rules(group, MONITORING_NS, age, group, list, { "app.kubernetes.io/part-of": "kube-prometheus" }))
  if (has("cert-manager")) {
    out.push(
      rules("cert-manager", "cert-manager", age, "cert-manager", [
        alert("CertManagerCertExpirySoon", "avg by (exported_namespace, namespace, name) (certmanager_certificate_expiration_timestamp_seconds - time()) < (21 * 24 * 3600)", { for: "1h", severity: "warning", summary: "The cert {{ $labels.name }} is {{ $value | humanizeDuration }} from expiry, it should have renewed over a week ago." }),
        alert("CertManagerCertNotReady", 'max by (name, exported_namespace, namespace, condition) (certmanager_certificate_ready_status{condition!="True"} == 1)', { for: "10m", severity: "critical", summary: "The cert {{ $labels.name }} is not ready to serve traffic." }),
        alert("CertManagerHittingRateLimits", 'sum by (host) (rate(certmanager_http_acme_client_request_count{status="429"}[5m])) > 0', { for: "5m", severity: "critical", summary: "Cert manager hitting LetsEncrypt rate limits." }),
      ]),
    )
  }
  if (has("cnpg-system")) {
    out.push(
      rules("cloudnative-pg", "cnpg-system", age, "cloudnative-pg", [
        alert("CNPGClusterHACritical", 'max by (namespace, cluster) (cnpg_pg_replication_streaming_replicas{namespace!=""} - cnpg_pg_replication_is_wal_receiver_up{namespace!=""}) < 1', { for: "5m", severity: "critical", summary: "CNPG cluster {{ $labels.cluster }} has no standby replicas." }),
        alert("CNPGClusterHighReplicationLag", 'max by (namespace, cluster) (cnpg_pg_replication_lag{namespace!=""}) * 1000 > 1000', { for: "5m", severity: "warning", summary: "CNPG cluster {{ $labels.cluster }} replicas lag more than a second behind." }),
        alert("CNPGClusterWALArchivingFailing", 'max by (namespace, cluster) (cnpg_pg_stat_archiver_last_failed_time - cnpg_pg_stat_archiver_last_archived_time) > 1', { for: "1m", severity: "warning", summary: "CNPG cluster {{ $labels.cluster }} fails to archive WAL files." }),
      ]),
    )
  }
  if (has("flux-system")) {
    out.push(
      rules("flux", "flux-system", age, "flux", [
        alert("FluxReconciliationFailure", 'max by (exported_namespace, name, kind) (gotk_resource_info{ready="False"}) > 0', { for: "15m", severity: "warning", summary: "{{ $labels.kind }} {{ $labels.exported_namespace }}/{{ $labels.name }} reconciliation has been failing for more than fifteen minutes." }),
      ]),
    )
  }
  if (has("storefront")) {
    out.push(
      rules("storefront-slo", "storefront", teamAge(), "storefront-slo", [
        { record: "storefront:http_requests:rate5m", expr: 'sum by (cluster, service, code) (rate(http_requests_total{namespace="storefront"}[5m]))' },
        alert("StorefrontHighErrorRate", 'sum by (cluster, service) (storefront:http_requests:rate5m{code=~"5.."}) / sum by (cluster, service) (storefront:http_requests:rate5m) > 0.02', { for: "10m", severity: "critical", summary: "More than 2% of {{ $labels.service }} requests fail.", runbook: "https://runbooks.acme.io/storefront/high-error-rate" }),
        alert("StorefrontCheckoutLatencyHigh", 'histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{namespace="storefront", route="/checkout"}[5m]))) > 1.5', { for: "10m", severity: "warning", summary: "95% of checkouts take longer than 1.5s.", runbook: "https://runbooks.acme.io/storefront/checkout-latency" }),
        alert("StorefrontRedisDown", 'redis_up{namespace="storefront"} == 0', { for: "2m", severity: "critical", summary: "The storefront's session store is down: shoppers are logged out." }),
      ], { team: "team-storefront" }),
    )
  }
  if (has("payments")) {
    const staging = c.spec.environment === "staging"
    const slo = rules("payments-slo", "payments", teamAge(), "payments-slo", [
      { record: "payments:api_errors:ratio_rate5m", expr: 'sum(rate(http_requests_total{namespace="payments", service="payments-api", code=~"5.."}[5m])) / sum(rate(http_requests_total{namespace="payments", service="payments-api"}[5m]))' },
      { record: "payments:api_errors:ratio_rate1h", expr: 'sum(rate(http_requests_total{namespace="payments", service="payments-api", code=~"5.."}[1h])) / sum(rate(http_requests_total{namespace="payments", service="payments-api"}[1h]))' },
      alert("PaymentsApiErrorBudgetBurn", "payments:api_errors:ratio_rate1h > (14.4 * 0.001) and payments:api_errors:ratio_rate5m > (14.4 * 0.001)", { for: "2m", severity: "critical", summary: "payments-api is burning its 99.9% error budget 14× too fast.", runbook: "https://runbooks.acme.io/payments/error-budget-burn" }),
      alert("PaymentsWorkerQueueBacklog", 'sum(payments_queue_depth{namespace="payments"}) > 500', { for: "10m", severity: "warning", summary: "More than 500 payments are waiting for a worker." }),
      alert("LedgerReconcileMissed", 'time() - kube_cronjob_status_last_successful_time{namespace="payments", cronjob="ledger-reconcile"} > 26 * 3600', { severity: "warning", summary: "The nightly ledger reconciliation hasn't succeeded in over a day." }),
      // New on the 3.9 branch, so far only on staging, with a typo in its range.
      ...(staging ? [alert("PaymentsApiLatencyHigh", 'histogram_quantile(0.99, sum by (le) (rate(http_request_duration_seconds_bucket{namespace="payments", service="payments-api"}[5min]))) > 0.8', { for: "10m", severity: "warning", summary: "1% of payments-api requests take longer than 800ms." })] : []),
    ], { team: "team-payments" })
    if (staging) {
      slo.metadata.generation = 4
      since.set(slo, ago(2 * DAY + 3 * HOUR))
    }
    out.push(slo)
  }
  if (has("search")) {
    out.push(
      rules("search", "search", teamAge(), "search", [
        alert("ElasticsearchClusterRed", 'elasticsearch_cluster_health_status{namespace="search", color="red"} == 1', { for: "5m", severity: "critical", summary: "Elasticsearch cluster is red: some primary shards are unassigned." }),
        alert("ElasticsearchDiskWatermarkHigh", 'elasticsearch_filesystem_data_available_bytes{namespace="search"} / elasticsearch_filesystem_data_size_bytes{namespace="search"} < 0.15', { for: "15m", severity: "warning", summary: "An Elasticsearch node is past its high disk watermark: shards move off it." }),
        alert("SearchApiLatencyHigh", 'histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{namespace="search", service="search-api"}[5m]))) > 0.3', { for: "10m", severity: "warning", summary: "95% of searches take longer than 300ms." }),
      ], { team: "team-search" }),
    )
  }

  // ---------------------------------------------------------------- routing

  const config = (name: string, ns: string, ageMs: number, spec: Record<string, unknown>, labels: Record<string, string> = {}): K8sObject => ({
    apiVersion: CONFIG_API,
    kind: "AlertmanagerConfig",
    metadata: meta(ctx, name, ns, ageMs, { labels }),
    spec,
  })
  const slack = (secret: string, channel: string) => ({
    apiURL: { name: secret, key: "webhook-url" },
    channel,
    sendResolved: true,
    title: "[{{ .Status | toUpper }}] {{ .CommonLabels.alertname }} ({{ .CommonLabels.cluster }})",
    text: "{{ range .Alerts }}{{ .Annotations.summary }}\n{{ end }}",
  })
  out.push(
    config("platform", MONITORING_NS, alertmanager.metadata.creationTimestamp ? ageOf(alertmanager) - MIN : age, {
      route: {
        receiver: prod ? "platform-pagerduty" : "platform-slack",
        groupBy: ["alertname", "cluster", "namespace"],
        groupWait: "30s",
        groupInterval: "5m",
        repeatInterval: "4h",
        routes: [
          { receiver: "null", matchers: [{ name: "alertname", value: "Watchdog|InfoInhibitor", matchType: "=~" }] },
          ...(prod ? [{ receiver: "platform-slack", matchers: [{ name: "severity", value: "warning|info", matchType: "=~" }] }] : []),
        ],
      },
      receivers: [
        { name: "null" },
        { name: "platform-slack", slackConfigs: [slack("alertmanager-slack", `#alerts-${short}`)] },
        ...(prod ? [{ name: "platform-pagerduty", pagerdutyConfigs: [{ routingKey: { name: "alertmanager-pagerduty", key: "routing-key" }, severity: "{{ .CommonLabels.severity }}" }] }] : []),
      ],
      inhibitRules: [
        { sourceMatch: [{ name: "severity", value: "critical" }], targetMatch: [{ name: "severity", value: "warning|info", matchType: "=~" }], equal: ["alertname", "namespace"] },
        { sourceMatch: [{ name: "alertname", value: "InfoInhibitor" }], targetMatch: [{ name: "severity", value: "info" }], equal: ["namespace"] },
      ],
    }),
  )
  if (has("payments")) {
    out.push(
      config("payments", "payments", teamAge(), {
        route: { receiver: "payments-oncall", groupBy: ["alertname", "service"], repeatInterval: prod ? "1h" : "12h", matchers: [{ name: "severity", value: "critical|warning", matchType: "=~" }] },
        receivers: [
          prod
            ? { name: "payments-oncall", pagerdutyConfigs: [{ routingKey: { name: "payments-alerting", key: "pagerduty-routing-key" }, severity: "{{ .CommonLabels.severity }}" }], slackConfigs: [{ ...slack("payments-alerting", "#payments-alerts"), apiURL: { name: "payments-alerting", key: "slack-webhook-url" } }] }
            : { name: "payments-oncall", slackConfigs: [{ ...slack("payments-alerting", `#payments-${short}`), apiURL: { name: "payments-alerting", key: "slack-webhook-url" } }] },
        ],
      }, { team: "team-payments" }),
    )
  }
  if (has("storefront")) {
    out.push(config("storefront", "storefront", teamAge(), { route: { receiver: "storefront-slack", groupBy: ["alertname", "service"] }, receivers: [{ name: "storefront-slack", slackConfigs: [slack("storefront-alerting", "#storefront-alerts")] }] }, { team: "team-storefront" }))
  }
  if (has("search")) {
    // Its Slack webhook was never added to the secret store, so there's no Secret.
    out.push(config("search", "search", teamAge(), { route: { receiver: "search-slack", groupBy: ["alertname"] }, receivers: [{ name: "search-slack", slackConfigs: [slack("search-slack", "#search-alerts")] }] }, { team: "team-search" }))
  }

  // ---------------------------------------------------------------- Grafana

  const grafanaDeploy = workload("grafana-deployment")
  const grafana: K8sObject = {
    apiVersion: GRAFANA_API,
    kind: "Grafana",
    metadata: meta(ctx, "grafana", MONITORING_NS, grafanaDeploy ? ageOf(grafanaDeploy) + MIN : age, { labels: { dashboards: "grafana" } }),
    spec: {
      version: GRAFANA_VERSION,
      config: {
        server: { root_url: `https://grafana.${short}.acme.io` },
        "auth.generic_oauth": { enabled: "true", name: "Acme SSO", client_id: "grafana", scopes: "openid profile email groups", auth_url: "https://login.acme.io/oauth2/authorize", token_url: "https://login.acme.io/oauth2/token", role_attribute_path: "contains(groups[*], 'platform-admins') && 'Admin' || 'Viewer'" },
        unified_alerting: { enabled: "true" },
      },
      deployment: {
        spec: {
          template: {
            spec: {
              containers: [
                {
                  name: "grafana",
                  image: `grafana/grafana:${GRAFANA_VERSION}`,
                  env: [
                    { name: "GF_SECURITY_ADMIN_USER", valueFrom: { secretKeyRef: { name: "grafana-admin", key: "admin-user" } } },
                    { name: "GF_SECURITY_ADMIN_PASSWORD", valueFrom: { secretKeyRef: { name: "grafana-admin", key: "admin-password" } } },
                  ],
                },
              ],
            },
          },
        },
      },
    },
    status: { stage: "complete", stageStatus: "success" },
  }
  out.push(grafana)
  if (grafanaDeploy) grafanaDeploy.metadata.ownerReferences = [ownerRef(grafana)]

  const gobj = (kind: string, name: string, ns: string, ageMs: number, spec: Record<string, unknown>, labels: Record<string, string> = {}): K8sObject => ({
    apiVersion: GRAFANA_API,
    kind,
    metadata: meta(ctx, name, ns, ageMs, { labels }),
    spec: { instanceSelector: INSTANCE, ...(ns === MONITORING_NS ? {} : { allowCrossNamespaceImport: true }), ...spec },
  })
  const gAge = ageOf(grafana) - MIN
  out.push(
    gobj("GrafanaDatasource", "prometheus", MONITORING_NS, gAge, {
      uid: "prometheus",
      datasource: { name: "Prometheus", type: "prometheus", access: "proxy", url: "http://prometheus-k8s.monitoring.svc:9090", isDefault: true, jsonData: { timeInterval: "30s", httpMethod: "POST" } },
    }),
    gobj("GrafanaDatasource", "alertmanager", MONITORING_NS, gAge, {
      uid: "alertmanager",
      datasource: { name: "Alertmanager", type: "alertmanager", access: "proxy", url: "http://alertmanager-main.monitoring.svc:9093", jsonData: { implementation: "prometheus", handleGrafanaManagedAlerts: true } },
    }),
    gobj("GrafanaFolder", "kubernetes", MONITORING_NS, gAge, { title: "Kubernetes" }),
    gobj("GrafanaFolder", "platform", MONITORING_NS, gAge, { title: "Platform" }),
  )
  const prom = [{ inputName: "DS_PROMETHEUS", datasourceName: "Prometheus" }]
  const platformDashboard = (name: string, folder: string, source: Record<string, unknown>) => gobj("GrafanaDashboard", name, MONITORING_NS, gAge - r.int(1, 30) * MIN, { folderRef: folder, resyncPeriod: "24h", datasources: prom, ...source })
  out.push(
    platformDashboard("kubernetes-global", "kubernetes", { grafanaCom: { id: 15757, revision: 43 } }),
    platformDashboard("kubernetes-namespaces", "kubernetes", { grafanaCom: { id: 15758, revision: 42 } }),
    platformDashboard("kubernetes-pods", "kubernetes", { grafanaCom: { id: 15760, revision: 36 } }),
    platformDashboard("node-exporter-full", "kubernetes", { grafanaCom: { id: 1860, revision: 41 } }),
    platformDashboard("prometheus", "platform", { grafanaCom: { id: 3662, revision: 2 } }),
    platformDashboard("alertmanager", "platform", { grafanaCom: { id: 9578, revision: 4 } }),
  )
  if (has("ingress-nginx")) out.push(platformDashboard("ingress-nginx", "platform", { url: "https://raw.githubusercontent.com/kubernetes/ingress-nginx/main/deploy/grafana/dashboards/nginx.json" }))
  if (has("cert-manager")) out.push(platformDashboard("cert-manager", "platform", { grafanaCom: { id: 20842, revision: 3 } }))
  if (has("flux-system")) {
    out.push(
      platformDashboard("flux-control-plane", "platform", { url: "https://raw.githubusercontent.com/fluxcd/flux2-monitoring-example/main/monitoring/configs/dashboards/control-plane.json" }),
      platformDashboard("flux-cluster", "platform", { url: "https://raw.githubusercontent.com/fluxcd/flux2-monitoring-example/main/monitoring/configs/dashboards/cluster.json" }),
    )
  }
  if (has("cnpg-system")) out.push(platformDashboard("cloudnative-pg", "platform", { grafanaCom: { id: 20417, revision: 4 } }))

  const team = (ns: string) => ({ team: `team-${ns}` })
  if (has("storefront")) {
    const fAge = teamAge()
    out.push(
      gobj("GrafanaFolder", "storefront", "storefront", fAge, { title: "Storefront" }, team("storefront")),
      gobj("GrafanaDashboard", "storefront-overview", "storefront", fAge - HOUR, {
        folderRef: "storefront",
        json: dashboardJson("Storefront", "storefront-overview", "storefront", [
          ["Requests per second", 'sum by (service) (storefront:http_requests:rate5m)'],
          ["Error ratio", 'sum(storefront:http_requests:rate5m{code=~"5.."}) / sum(storefront:http_requests:rate5m)'],
          ["Checkout p95", 'histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{namespace="storefront", route="/checkout"}[5m])))'],
          ["Redis memory", 'redis_memory_used_bytes{namespace="storefront"}'],
        ]),
      }, team("storefront")),
    )
    if (c.name === "prod-us-east-1") {
      // Tried on prod-us first, without allowCrossNamespaceImport: no Grafana instance takes it.
      const checkout = gobj("GrafanaDashboard", "storefront-checkout", "storefront", 5 * DAY + 2 * HOUR, {
        folderRef: "storefront",
        json: dashboardJson("Checkout funnel", "storefront-checkout", "storefront", [
          ["Carts to checkouts", 'sum(rate(storefront_checkout_started_total[5m])) / sum(rate(storefront_cart_created_total[5m]))'],
          ["Checkouts to orders", 'sum(rate(storefront_order_placed_total[5m])) / sum(rate(storefront_checkout_started_total[5m]))'],
        ]),
      }, team("storefront"))
      delete checkout.spec.allowCrossNamespaceImport
      out.push(checkout)
    }
  }
  if (has("payments")) {
    const fAge = teamAge()
    out.push(
      gobj("GrafanaFolder", "payments", "payments", fAge, { title: "Payments" }, team("payments")),
      gobj("GrafanaDashboard", "payments-overview", "payments", fAge - HOUR, {
        folderRef: "payments",
        json: dashboardJson("Payments", "payments-overview", "payments", [
          ["Error budget burn (1h)", "payments:api_errors:ratio_rate1h / 0.001"],
          ["Card captures per minute", 'sum(rate(payments_captures_total{namespace="payments"}[5m])) * 60'],
          ["Queue depth", 'sum(payments_queue_depth{namespace="payments"})'],
          ["Worker restarts", 'sum(increase(kube_pod_container_status_restarts_total{namespace="payments", container="payments-worker"}[1h]))'],
        ]),
      }, team("payments")),
      gobj("GrafanaAlertRuleGroup", "payments-business", "payments", fAge - 2 * HOUR, {
        folderRef: "payments",
        interval: "1m",
        rules: [
          {
            uid: "payments-no-captures",
            title: "No card captures in 15 minutes",
            condition: "C",
            for: "5m",
            noDataState: "Alerting",
            execErrState: "Error",
            data: [
              { refId: "A", datasourceUid: "prometheus", relativeTimeRange: { from: 900, to: 0 }, model: { refId: "A", expr: 'sum(increase(payments_captures_total{namespace="payments"}[15m]))' } },
              { refId: "C", datasourceUid: "__expr__", model: { refId: "C", type: "threshold", expression: "A", conditions: [{ evaluator: { type: "lt", params: [1] } }] } },
            ],
            labels: { severity: prod ? "critical" : "warning", team: "payments" },
            annotations: { summary: "No card payment was captured in the last 15 minutes." },
          },
          ...(prod
            ? [
                {
                  uid: "payments-ledger-drift",
                  title: "Ledger debits and credits differ",
                  condition: "C",
                  for: "15m",
                  noDataState: "OK",
                  execErrState: "Error",
                  data: [
                    { refId: "A", datasourceUid: "payments-ledger", relativeTimeRange: { from: 3600, to: 0 }, model: { refId: "A", format: "table", rawSql: "SELECT abs(sum(debit) - sum(credit)) AS drift FROM ledger_entries WHERE created_at > now() - interval '1 hour'" } },
                    { refId: "C", datasourceUid: "__expr__", model: { refId: "C", type: "threshold", expression: "A", conditions: [{ evaluator: { type: "gt", params: [0] } }] } },
                  ],
                  labels: { severity: "critical", team: "payments" },
                  annotations: { summary: "The ledger's debits and credits of the last hour don't balance." },
                },
              ]
            : []),
        ],
      }, team("payments")),
    )
    // Production's ledger dashboards read a read-only replica through the warehouse sync's role.
    const ro = objs.find((o) => o.kind === "Secret" && o.metadata.namespace === "payments" && o.metadata.name === "payments-db-analytics-ro")
    if (ro) {
      out.push(
        gobj("GrafanaDatasource", "payments-ledger", "payments", fAge - HOUR, {
          uid: "payments-ledger",
          datasource: { name: "Payments ledger", type: "grafana-postgresql-datasource", access: "proxy", url: "payments-db-ro.payments.svc:5432", user: "${PG_USER}", jsonData: { database: "ledger", sslmode: "require", postgresVersion: 1700 }, secureJsonData: { password: "${PG_PASSWORD}" } },
          valuesFrom: [
            { targetPath: "user", valueFrom: { secretKeyRef: { name: ro.metadata.name, key: "username" } } },
            { targetPath: "secureJsonData.password", valueFrom: { secretKeyRef: { name: ro.metadata.name, key: "password" } } },
          ],
        }, team("payments")),
        gobj("GrafanaDashboard", "payments-ledger", "payments", fAge - 2 * HOUR, {
          folderRef: "payments",
          datasources: [{ inputName: "DS_LEDGER", datasourceName: "Payments ledger" }],
          json: dashboardJson("Ledger", "payments-ledger", "payments", [
            ["Entries per hour", "SELECT date_trunc('hour', created_at) AS time, count(*) FROM ledger_entries GROUP BY 1 ORDER BY 1"],
            ["Drift", "SELECT date_trunc('hour', created_at) AS time, sum(debit) - sum(credit) AS drift FROM ledger_entries GROUP BY 1 ORDER BY 1"],
          ]),
        }, team("payments")),
      )
    }
  }
  if (has("search")) {
    const fAge = teamAge()
    const panels: [string, string][] = [
      ["Search p95", 'histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{namespace="search", service="search-api"}[5m])))'],
      ["Cluster health", 'elasticsearch_cluster_health_status{namespace="search"}'],
    ]
    out.push(
      gobj("GrafanaFolder", "search", "search", fAge, { title: "Search" }, team("search")),
      gobj("GrafanaDashboard", "search-overview", "search", fAge - HOUR, { folderRef: "search", json: dashboardJson("Search latency", "search-overview", "search", panels) }, team("search")),
    )
    if (c.spec.environment === "staging") {
      // Its replacement, with a new uid but the old title, while the old one is still there.
      out.push(gobj("GrafanaDashboard", "search-latency", "search", 2 * DAY + 5 * HOUR, { folderRef: "search", json: dashboardJson("Search latency", "search-latency", "search", [...panels, ["Indexing rate", 'sum(rate(elasticsearch_indices_indexing_index_total{namespace="search"}[5m]))']]) }, team("search")))
    }
  }

  // ---------------------------------------------------------------- statuses

  const all = [...objs, ...out]
  const at = (o: K8sObject) => since.get(o) ?? o.metadata.creationTimestamp!
  bindMonitoring(all, at)
  syncGrafana(all, at)
  return out
}
