// Argo Workflows on staging: the storefront releases itself through a
// workflow that waits for someone's word (one waits now, one runs its tests,
// one failed on them), and payments reconciles its ledger every night.
//
// `advance` does what its controller does next with a workflow, from what has
// ended: the seed plays it through to where each stands, and the server as
// time goes. Only what these templates use is here: a DAG of containers and
// waits, with `dependencies`, `when` and an exit handler.

import type { K8sObject } from "../../types"
import { makeEvent, makePod, meta, ownerRef, type BuildCtx } from "../objects"
import { DAY, HOUR, MIN, rng, type Rng } from "../rand"
import type { ClusterSeed } from "./fleet"

export const ARGO_WORKFLOWS_NS = "argo"
const API = "argoproj.io/v1alpha1"
const L = "workflows.argoproj.io"
const KINDS = ["Workflow", "CronWorkflow", "WorkflowTemplate", "ClusterWorkflowTemplate", "WorkflowEventBinding"]

export const hasArgoWorkflows = (c: ClusterSeed) => c.namespaces.some((n) => n.name === ARGO_WORKFLOWS_NS)
export const isArgoWorkflows = (o: K8sObject) => o.apiVersion === API && KINDS.includes(o.kind)
export const isWorkflow = (o: K8sObject) => o.apiVersion === API && o.kind === "Workflow"

interface Task {
  name: string
  template: string
  dependencies?: string[]
  when?: string
}
interface Template {
  name: string
  container?: { image: string }
  suspend?: object
  dag?: { tasks: Task[] }
}
interface Node {
  id: string
  name: string
  displayName: string
  type: string
  phase: string
  templateName: string
  startedAt: string
  finishedAt?: string
  message?: string
  boundaryID?: string
  children?: string[]
}

const DONE = ["Succeeded", "Failed", "Error", "Skipped", "Omitted"]
/** Whether a workflow is over, however it went. */
export const isWorkflowOver = (o: K8sObject) => ["Succeeded", "Failed", "Error"].includes(o.status?.phase)
const nodesOf = (wf: K8sObject): Node[] => Object.values(wf.status?.nodes ?? {})

/** What a workflow gives a parameter: its own, else its template's default. */
const parameter = (wf: K8sObject, spec: K8sObject["spec"], name: string) =>
  [...(wf.spec.arguments?.parameters ?? []), ...(spec.arguments?.parameters ?? [])].find((p: { name: string; value?: string }) => p.name === name)?.value

const filled = (wf: K8sObject, spec: K8sObject["spec"], text: string) => text.replace(/\{\{workflow\.parameters\.([\w-]+)\}\}/g, (_, n: string) => String(parameter(wf, spec, n) ?? ""))

function note(wf: K8sObject, phase: string, at: string, message?: string) {
  const over = ["Succeeded", "Failed", "Error"].includes(phase)
  const pods = nodesOf(wf).filter((n) => n.type === "Pod")
  wf.metadata.labels = { ...wf.metadata.labels, [`${L}/phase`]: phase, ...(over ? { [`${L}/completed`]: "true" } : {}) }
  wf.status = {
    ...wf.status,
    phase,
    startedAt: wf.status?.startedAt ?? at,
    ...(over ? { finishedAt: at } : {}),
    ...(message ? { message } : {}),
    ...(pods.length ? { progress: `${pods.filter((n) => n.phase === "Succeeded").length}/${pods.length}` } : {}),
    conditions: over ? [{ type: "PodRunning", status: "False" }, { type: "Completed", status: "True" }] : [{ type: "PodRunning", status: pods.some((n) => n.phase === "Running") ? "True" : "False" }],
  }
}

/** Ends one that can't start as it is. */
export function refuseWorkflow(wf: K8sObject, at: string, message: string) {
  note(wf, "Error", at, message)
}

/**
 * What its controller does next: the steps it starts now that can (their
 * nodes are on the workflow), those it leaves out, and once none is left, its
 * exit handler, then its end. What it returns runs in a pod.
 */
export function advance(wf: K8sObject, spec: K8sObject["spec"], at: string): Node[] {
  if (isWorkflowOver(wf)) return []
  const name = wf.metadata.name
  const templates: Template[] = spec.templates
  const entry = templates.find((t) => t.name === (wf.spec.entrypoint ?? spec.entrypoint))
  const tasks = entry?.dag?.tasks ?? []
  wf.status = { startedAt: at, ...wf.status, storedWorkflowTemplateSpec: structuredClone(spec) }
  const nodes: Record<string, Node> = (wf.status.nodes ??= { [name]: { id: name, name, displayName: name, type: "DAG", phase: "Running", templateName: entry?.name ?? "", startedAt: at, children: [] } })
  const idOf = (task: string) => `${name}-${rng(`${name}/${task}`).int(100_000_000, 4_000_000_000)}`
  const nodeOf = (task: string): Node | undefined => nodes[idOf(task)]
  const told = wf.spec.shutdown as string | undefined
  const started: Node[] = []
  const add = (task: string, template: string, type: string, phase: string, more: Partial<Node> = {}) => {
    const node: Node = { id: idOf(task), name: `${name}.${task}`, displayName: task, type, phase, templateName: template, startedAt: at, boundaryID: name, ...(DONE.includes(phase) ? { finishedAt: at } : {}), ...more }
    nodes[node.id] = node
    if (type === "Pod") started.push(node)
    return node
  }
  if (told) {
    // What runs is ended with it, and a wait too.
    for (const n of Object.values(nodes)) if (n.id !== name && n.phase === "Running" && !(told === "Stop" && n.displayName.endsWith(".onExit"))) Object.assign(n, { phase: "Failed", finishedAt: at, message: `workflow shutdown with strategy:  ${told}` })
  }
  for (let again = !told && !wf.spec.suspend; again; ) {
    again = false
    for (const t of tasks) {
      const before = (t.dependencies ?? []).map(nodeOf)
      if (nodeOf(t.name) || before.some((n) => !n || !DONE.includes(n.phase))) continue
      const template = templates.find((x) => x.name === t.template)!
      const [is, wanted] = filled(wf, spec, t.when ?? "").split(" == ")
      const node = before.some((n) => ["Failed", "Error", "Omitted"].includes(n!.phase))
        ? add(t.name, t.template, "Skipped", "Omitted", { message: "omitted: depends condition not met" })
        : t.when && is !== wanted
          ? add(t.name, t.template, "Skipped", "Skipped", { message: `when '${is} == ${wanted}' evaluated false` })
          : add(t.name, t.template, template.suspend ? "Suspend" : "Pod", "Running")
      for (const parent of before.length ? before : [nodes[name]]) parent!.children = [...(parent!.children ?? []), node.id]
      again = true
    }
  }
  const root = nodes[name]
  const running = Object.values(nodes).some((n) => n.id !== name && n.phase === "Running")
  const broke = Object.values(nodes).some((n) => n.id !== name && !n.displayName.endsWith(".onExit") && ["Failed", "Error"].includes(n.phase))
  if (running || (wf.spec.suspend && !told && tasks.some((t) => !nodeOf(t.name)))) return note(wf, "Running", at), started
  const phase = broke || told ? "Failed" : "Succeeded"
  if (root.phase === "Running") Object.assign(root, { phase, finishedAt: at })
  const exit = `${name}.onExit`
  if (spec.onExit && told !== "Terminate" && !nodeOf(exit)) {
    add(exit, spec.onExit, "Pod", "Running", { name: exit, boundaryID: undefined })
    note(wf, "Running", at)
    return started
  }
  note(wf, phase, at, told && `Stopped with strategy '${told}'`)
  return started
}

/** The pod a step runs in: Argo's own container beside the step's, which `kubectl` picks. */
export function stepPod(ctx: BuildCtx, wf: K8sObject, spec: K8sObject["spec"], node: Node, ageMs: number): K8sObject {
  const image = (spec.templates as Template[]).find((t) => t.name === node.templateName)?.container?.image ?? "busybox:1.37"
  const pod = makePod(
    ctx,
    wf,
    {
      metadata: { labels: { [`${L}/workflow`]: wf.metadata.name, [`${L}/completed`]: "false" }, annotations: { "kubectl.kubernetes.io/default-container": "main", [`${L}/node-id`]: node.id, [`${L}/node-name`]: node.name } },
      spec: { containers: [{ name: "wait", image: "quay.io/argoproj/argoexec:v4.1.8" }, { name: "main", image }] },
    },
    node.id === wf.metadata.name ? node.id : `${wf.metadata.name}-${node.templateName}-${node.id.slice(wf.metadata.name.length + 1)}`,
    "Running",
    ageMs,
  )
  pod.spec.restartPolicy = "Never"
  // By name, as the kubelet lists them.
  pod.status!.containerStatuses.sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name))
  for (const s of pod.status!.containerStatuses) (s.restartCount = 0), delete s.lastState
  return pod
}

/** Ends a step and its pod: well, or as its container failed. */
export function endStep(wf: K8sObject, node: Node, pod: K8sObject | undefined, at: string, code = 0) {
  if (node.phase === "Running") Object.assign(node, { phase: code ? "Failed" : "Succeeded", finishedAt: at, ...(code ? { message: `main: Error (exit code ${code})` } : {}) })
  note(wf, wf.status!.phase, at)
  if (!pod) return
  const failed = code > 0
  pod.metadata.labels![`${L}/completed`] = "true"
  pod.status = {
    ...pod.status,
    phase: failed ? "Failed" : "Succeeded",
    conditions: pod.status!.conditions.map((c: { type: string }) => (c.type === "Ready" || c.type === "ContainersReady" ? { ...c, status: "False", reason: failed ? "PodFailed" : "PodCompleted" } : c)),
    containerStatuses: pod.status!.containerStatuses.map((c: { name: string }) => {
      const exitCode = c.name === "main" ? code : 0
      return { ...c, ready: false, started: false, state: { terminated: { exitCode, reason: exitCode ? "Error" : "Completed", startedAt: node.startedAt, finishedAt: at } } }
    }),
  }
}

/** The spec its steps are read from: its template's, or its own. */
export function specOf(wf: K8sObject, find: (kind: string, name: string) => K8sObject | undefined): K8sObject["spec"] | undefined {
  const ref = wf.spec.workflowTemplateRef as { name: string; clusterScope?: boolean } | undefined
  return ref ? find(ref.clusterScope ? "ClusterWorkflowTemplate" : "WorkflowTemplate", ref.name)?.spec : wf.spec
}

/** How long a step takes, in the seed: the server's are over sooner, for whoever watches. */
const TOOK: Record<string, number> = { fetch: 9_000, test: 74_000, scan: 41_000, publish: 22_000, notify: 3_000, export: 48_000, reconcile: 132_000, report: 11_000, prune: 17_000 }

const SAID: Record<string, string[]> = {
  fetch: ["Cloning into '/work/source'...", "Receiving objects: 100% (1284/1284), 2.41 MiB | 18.20 MiB/s, done."],
  test: ["+ npm test", "PASS src/cart/total.test.ts", "PASS src/catalog/search.test.ts", "PASS src/stock/reserve.test.ts"],
  scan: ["2 packages scanned", "No known vulnerabilities found"],
  publish: ["Pushing ghcr.io/acme/storefront", "latest: digest: sha256:4f1c0a9d size: 1786"],
  notify: ["Posting to #deploys", "HTTP/2 200"],
  export: ["Reading ledger_entries", "Exported 48210 entries to /work/ledger.csv"],
  reconcile: ["Loading the bank's statement", "Matched 48207 of 48210 entries", "3 entries within tolerance"],
  report: ["Wrote reports/ledger.html"],
  prune: ["Looking for images older than 30 days", "Removed 14 images"],
}
const BROKE: Record<string, string[]> = { test: ["FAIL src/checkout/total.test.ts", "  ● adds the shipping once", "    expect(received).toBe(expected)", "    Expected: 39.99", "    Received: 41.97", "Tests: 1 failed, 63 passed, 64 total"] }

const stepOf = (pod: K8sObject) => pod.metadata.name.slice(String(pod.metadata.labels?.[`${L}/workflow`]).length + 1).replace(/-\d+$/, "")
export const isStepPod = (pod: K8sObject) => !!pod.metadata.labels?.[`${L}/workflow`]

/** What a step's pod printed, written as it ran. */
export function argoStepLogs(pod: K8sObject, container: string): string[] {
  const state = pod.status?.containerStatuses?.find((c: { name: string }) => c.name === container)?.state
  if (!state?.terminated && !state?.running) return []
  const from = Date.parse(state.terminated?.startedAt ?? state.running.startedAt)
  const to = state.terminated ? Date.parse(state.terminated.finishedAt) : Date.now()
  const step = stepOf(pod)
  const said =
    container === "wait"
      ? ['level=INFO msg="Starting Workflow Executor" version=v4.1.8', ...(state.terminated ? ['level=INFO msg="Main container completed"', 'level=INFO msg="No output parameters"'] : [])]
      : [...(SAID[step] ?? ["Working"]), ...(state.terminated?.exitCode ? (BROKE[step] ?? ["Error: exit status 1"]) : [])]
  return said.map((l, i) => `${new Date(from + ((to - from) * (i + 1)) / (said.length + 1)).toISOString()} ${l}`)
}

export const argoStepLogLine = (pod: K8sObject, container: string, r: Rng, at: string) => `${at} ${container === "wait" ? 'level=INFO msg="Deadline monitor started"' : r.pick(SAID[stepOf(pod)] ?? ["Working"])}`

/** A line of its controller's log, about one of the workflows or schedules. */
export function argoWorkflowsLogLine(objects: K8sObject[], r: Rng, at: string): string {
  const about = objects.filter((o) => isWorkflow(o) || (o.kind === "CronWorkflow" && isArgoWorkflows(o)))
  const line = (msg: string, more = "") => `${at} time=${at} level=INFO msg="${msg}"${more}`
  if (!about.length) return line("Current Worker Numbers", " cronWorkflow=8 workflow=32")
  const o = r.pick(about)
  if (o.kind === "CronWorkflow") return line("Processing cron workflow", ` component=cron cronWorkflow=${o.metadata.namespace}/${o.metadata.name}`)
  return line(r.pick(["Processing workflow", "Workflow update successful", "TaskSet Reconciliation", isWorkflowOver(o) ? "Marking workflow completed" : "reconcile pods"]), ` component=workflow_worker namespace=${o.metadata.namespace} workflow=${o.metadata.name}`)
}

// ---------------------------------------------------------------- what runs where

const step = (name: string, image: string, ...args: string[]) => ({ name, container: { image, command: ["sh", "-c"], args } })

const RELEASE = {
  entrypoint: "main",
  onExit: "notify",
  serviceAccountName: "workflows",
  arguments: {
    parameters: [
      { name: "revision", value: "main", description: "The branch, tag or commit to release." },
      { name: "approve", value: "true", enum: ["true", "false"], description: "Whether someone has to say so before it is published." },
      { name: "channel", description: "Where it says how it went, such as #deploys." },
    ],
  },
  templates: [
    {
      name: "main",
      dag: {
        tasks: [
          { name: "fetch", template: "fetch" },
          { name: "test", template: "test", dependencies: ["fetch"] },
          { name: "scan", template: "scan", dependencies: ["fetch"] },
          { name: "approve", template: "approve", dependencies: ["test", "scan"], when: "{{workflow.parameters.approve}} == true" },
          { name: "publish", template: "publish", dependencies: ["approve"] },
        ],
      },
    },
    step("fetch", "alpine/git:2.49.1", "git clone --branch {{workflow.parameters.revision}} https://github.com/acme/storefront.git /work/source"),
    step("test", "node:24-alpine", "npm test"),
    step("scan", "aquasec/trivy:0.68.1", "trivy fs /work/source"),
    { name: "approve", suspend: {} },
    step("publish", "gcr.io/kaniko-project/executor:v1.24.0", "/kaniko/executor"),
    step("notify", "curlimages/curl:8.16.0", "curl -d status={{workflow.status}} $WEBHOOK"),
  ],
}
const LEDGER = {
  entrypoint: "main",
  arguments: { parameters: [{ name: "day", value: "yesterday", description: "The day whose entries are matched." }] },
  templates: [
    { name: "main", dag: { tasks: [{ name: "export", template: "export" }, { name: "reconcile", template: "reconcile", dependencies: ["export"] }, { name: "report", template: "report", dependencies: ["reconcile"] }] } },
    step("export", "postgres:18-alpine", "psql -c '\\copy ledger_entries to /work/ledger.csv'"),
    step("reconcile", "ghcr.io/acme/ledger-tools:1.8.0", "ledger reconcile /work/ledger.csv"),
    step("report", "ghcr.io/acme/ledger-tools:1.8.0", "ledger report"),
  ],
}
const PRUNE = { entrypoint: "main", templates: [{ name: "main", dag: { tasks: [{ name: "prune", template: "prune" }] } }, step("prune", "ghcr.io/acme/registry-tools:2.3.1", "registry prune --older-than 30d")] }

/** A workflow of the seed: how long ago it was made, and what went on. */
interface Played {
  ago: number
  parameters?: Record<string, string>
  breaks?: string
  /** Still at this step, now. */
  at?: string
  /** How long someone took to resume it. */
  waited?: number
  shutdown?: { at: string; strategy: "Stop" | "Terminate" }
}

export function argoWorkflowObjects(c: ClusterSeed, shared: BuildCtx): K8sObject[] {
  if (!hasArgoWorkflows(c)) return []
  // Its own random stream, so nothing seeded after it changes.
  const ctx = { ...shared, r: rng(`${c.name}/argo-workflows`) }
  const template = (kind: string, name: string, ns: string | undefined, team: string, description: string, spec: object): K8sObject => ({
    apiVersion: API, kind, metadata: meta(ctx, name, ns, 60 * DAY, { labels: { team }, annotations: { [`${L}/description`]: description } }), spec: structuredClone(spec),
  })
  const release = template("WorkflowTemplate", "release", "storefront", "storefront", "Tests the storefront, and publishes it once someone says so.", RELEASE)
  const ledger = template("WorkflowTemplate", "reconcile-ledger", "payments", "payments", "Matches a day's ledger entries with the bank's statement.", LEDGER)
  const prune = template("ClusterWorkflowTemplate", "prune-images", undefined, "platform", "Removes the images a team no longer runs.", PRUNE)
  const cron = (name: string, ns: string, of: K8sObject, spec: object, ago: number, status: object): K8sObject => ({
    apiVersion: API, kind: "CronWorkflow", metadata: meta(ctx, name, ns, 58 * DAY, {}),
    spec: { concurrencyPolicy: "Forbid", successfulJobsHistoryLimit: 3, failedJobsHistoryLimit: 3, ...spec, workflowSpec: { workflowTemplateRef: { name: of.metadata.name, ...(of.metadata.namespace ? {} : { clusterScope: true }) } } },
    status: { phase: "Active", succeeded: 0, failed: 0, lastScheduledTime: new Date(Date.now() - ago).toISOString(), ...status },
  })
  const nightly = cron("nightly-ledger", "payments", ledger, { schedules: ["0 3 * * *"], timezone: "Europe/Madrid" }, 11 * HOUR, { succeeded: 55, failed: 3 })
  const weekly = cron("prune-storefront", "storefront", prune, { schedules: ["0 5 * * mon", "0 5 1 * *"], suspend: true }, 9 * DAY, { succeeded: 8 })
  const out: K8sObject[] = [release, ledger, prune, nightly, weekly]
  const run = (of: K8sObject, ns: string, p: Played, by?: K8sObject) => out.push(...play(ctx, of, ns, p, by))
  run(release, "storefront", { ago: 2 * DAY, waited: 14 * MIN })
  run(release, "storefront", { ago: 6 * HOUR, parameters: { revision: "fix/shipping" }, breaks: "test" })
  run(release, "storefront", { ago: 3 * HOUR, parameters: { revision: "spike/new-cart" }, shutdown: { at: "test", strategy: "Stop" } })
  run(release, "storefront", { ago: 25 * MIN, parameters: { revision: "fix/shipping" } })
  run(release, "storefront", { ago: MIN, parameters: { revision: "main", approve: "false" }, at: "test" })
  run(prune, "storefront", { ago: 9 * DAY }, weekly)
  run(ledger, "payments", { ago: 59 * HOUR }, nightly)
  run(ledger, "payments", { ago: 35 * HOUR, breaks: "reconcile" }, nightly)
  run(ledger, "payments", { ago: 11 * HOUR }, nightly)
  return out
}

/** Plays a workflow through to where it stands. */
function play(ctx: BuildCtx, of: K8sObject, ns: string, p: Played, by?: K8sObject): K8sObject[] {
  let now = Date.now() - p.ago
  const iso = (t: number) => new Date(Math.min(t, Date.now())).toISOString()
  const scope = of.metadata.namespace ? "workflow-template" : "cluster-workflow-template"
  const name = by ? `${by.metadata.name}-${Math.floor(now / 1000)}` : `${of.metadata.name}-${ctx.r.hash(5)}`
  const wf: K8sObject = {
    apiVersion: API,
    kind: "Workflow",
    metadata: meta(ctx, name, ns, p.ago, {
      ...(by ? { ownerReferences: [ownerRef(by)] } : { generateName: `${of.metadata.name}-` }),
      labels: { [`${L}/${scope}`]: of.metadata.name, ...(by ? { [`${L}/cron-workflow`]: by.metadata.name } : {}) },
    }),
    spec: { workflowTemplateRef: { name: of.metadata.name, ...(of.metadata.namespace ? {} : { clusterScope: true }) }, arguments: { parameters: Object.entries(p.parameters ?? {}).map(([name, value]) => ({ name, value })) } },
  }
  const pods = new Map<string, K8sObject>()
  /** When each step running now ends. */
  const ends = new Map<string, number>()
  while (!isWorkflowOver(wf)) {
    for (const n of advance(wf, of.spec, iso(now))) {
      pods.set(n.id, stepPod(ctx, wf, of.spec, n, Date.now() - now))
      ends.set(n.id, n.displayName === p.at ? Infinity : now + Math.round((TOOK[n.templateName] ?? 10_000) * (0.85 + ctx.r.next() * 0.3)))
    }
    if (isWorkflowOver(wf)) break
    const node = (id: string) => wf.status!.nodes[id] as Node
    if (p.shutdown && !wf.spec.shutdown && [...ends.keys()].some((id) => node(id).displayName === p.shutdown!.at)) {
      now += 20_000
      wf.spec.shutdown = p.shutdown.strategy
      for (const id of ends.keys()) {
        Object.assign(node(id), { phase: "Failed", finishedAt: iso(now), message: `workflow shutdown with strategy:  ${p.shutdown.strategy}` })
        endStep(wf, node(id), pods.get(id), iso(now), 143)
      }
      ends.clear()
      continue
    }
    const [next] = [...ends].sort((a, b) => a[1] - b[1])
    if (next && next[1] <= Date.now()) {
      now = next[1]
      ends.delete(next[0])
      endStep(wf, node(next[0]), pods.get(next[0]), iso(now), node(next[0]).displayName === p.breaks ? 1 : 0)
      continue
    }
    const waiting = nodesOf(wf).find((n) => n.type === "Suspend" && n.phase === "Running")
    if (!waiting || !p.waited) break
    now += p.waited
    Object.assign(waiting, { phase: "Succeeded", finishedAt: iso(now) })
  }
  const events = isWorkflowOver(wf) ? [makeEvent(ctx, wf, wf.status!.phase === "Succeeded" ? "Normal" : "Warning", `Workflow${wf.status!.phase}`, wf.status!.message ?? (wf.status!.phase === "Succeeded" ? "Workflow completed" : "a step failed"), { ageMs: Date.now() - now, source: "workflow-controller" })] : []
  return [wf, ...pods.values(), ...events]
}

/** How soon the server ends a step, in the demo. */
export const stepTakes = (template: string) => 3000 + Math.min(6000, (TOOK[template] ?? 10_000) / 12)
