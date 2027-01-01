// Tekton Pipelines on staging and in the dev cluster, with the pipelines that
// build each team's application: on staging one is running, one failed on a
// test and one was cancelled; in dev one names a Task that isn't there.
//
// `nextOf` says what a run does next, from what has ended: the seed plays it
// through to where each run stands, and the server (`advanceRun`) as time goes.

import type { K8sObject } from "../../types"
import { makePod, meta, ownerRef, type BuildCtx } from "../objects"
import { DAY, HOUR, MIN, rng, type Rng } from "../rand"
import type { ClusterSeed } from "./fleet"

export const TEKTON_NS = "tekton-pipelines"
const API = "tekton.dev/v1"
const PIPELINE = "tekton.dev/pipeline"
const PIPELINE_RUN = "tekton.dev/pipelineRun"
const PIPELINE_TASK = "tekton.dev/pipelineTask"
const TASK = "tekton.dev/task"
const TASK_RUN = "tekton.dev/taskRun"

export const hasTekton = (c: ClusterSeed) => c.namespaces.some((n) => n.name === TEKTON_NS)
export const isTekton = (o: K8sObject) => o.apiVersion.startsWith("tekton.dev/")
export const isPipelineRun = (o: K8sObject) => o.kind === "PipelineRun" && isTekton(o)
export const isTaskRun = (o: K8sObject) => o.kind === "TaskRun" && isTekton(o)

interface PipelineTask {
  name: string
  taskRef: { name: string; kind: string }
  runAfter?: string[]
  when?: { input: string; operator: "in" | "notin"; values: string[] }[]
}

const succeeded = (o: K8sObject) => o.status?.conditions?.find((c: { type: string }) => c.type === "Succeeded")
/** Whether a run is over, however it went. */
export const isOver = (o: K8sObject) => ["True", "False"].includes(succeeded(o)?.status)
const failed = (o: K8sObject) => succeeded(o)?.status === "False"

/** Its one condition, which says all there is about how a run goes. */
export function setRun(o: K8sObject, status: "True" | "False" | "Unknown", reason: string, message: string, at: string) {
  o.status = { ...o.status, conditions: [{ type: "Succeeded", status, reason, message, lastTransitionTime: at }], ...(status === "Unknown" ? {} : { completionTime: at }) }
}

/** What a param is in a run: its own, else the pipeline's default. */
function paramOf(run: K8sObject, pipeline: K8sObject, name: string): unknown {
  return run.spec.params?.find((p: { name: string }) => p.name === name)?.value ?? pipeline.spec.params?.find((p: { name: string }) => p.name === name)?.default
}

const holds = (t: PipelineTask, run: K8sObject, pipeline: K8sObject) =>
  (t.when ?? []).every((w) => w.values.includes(String(paramOf(run, pipeline, /^\$\(params\.(.+)\)$/.exec(w.input)?.[1] ?? "") ?? w.input)) === (w.operator === "in"))

/**
 * What its controller does next with a run: the tasks to start, and once
 * there are none and none is running, that it is over. `taskRuns` are those it has.
 */
export function nextOf(run: K8sObject, pipeline: K8sObject, taskRuns: K8sObject[]): { start: PipelineTask[]; finally: boolean; skipped: { name: string; reason: string }[]; over?: { status: "True" | "False"; reason: string; message: string } } {
  const tasks: PipelineTask[] = pipeline.spec.tasks
  const last: PipelineTask[] = pipeline.spec.finally ?? []
  const of = (name: string) => taskRuns.find((t) => t.metadata.labels?.[PIPELINE_TASK] === name)
  const ended = (name: string) => !!of(name) && isOver(of(name)!)
  const told = run.spec.status as string | undefined
  const broke = tasks.some((t) => of(t.name) && failed(of(t.name)!))
  const stopping = broke || !!told
  const skipped = tasks.filter((t) => !of(t.name) && !holds(t, run, pipeline)).map((t) => ({ name: t.name, reason: "When Expressions evaluated to false" }))
  const settled = (name: string) => ended(name) || skipped.some((s) => s.name === name)
  const busy = taskRuns.some((t) => !isOver(t))
  const ready = stopping ? [] : tasks.filter((t) => !of(t.name) && !skipped.some((s) => s.name === t.name) && (t.runAfter ?? []).every(settled))
  if (ready.length || (busy && !last.some((t) => of(t.name)))) return { start: ready, finally: false, skipped }
  const left = told === "Cancelled" ? [] : last.filter((t) => !of(t.name))
  const all = stopping ? [...skipped, ...tasks.filter((t) => !of(t.name) && !skipped.some((s) => s.name === t.name)).map((t) => ({ name: t.name, reason: told ? "PipelineRun was gracefully cancelled" : "PipelineRun was stopping" }))] : skipped
  if (left.length || busy) return { start: left, finally: true, skipped: all }
  const broken = taskRuns.filter((t) => failed(t))
  const cancelled = broken.filter((t) => succeeded(t).reason === "TaskRunCancelled").length
  const message = `Tasks Completed: ${taskRuns.length} (Failed: ${broken.length - cancelled}, Cancelled ${cancelled}), Skipped: ${all.length}`
  if (told) return { start: [], finally: false, skipped: all, over: { status: "False", reason: "Cancelled", message: told === "StoppedRunFinally" ? message : `PipelineRun "${run.metadata.name}" was cancelled` } }
  if (broken.length) return { start: [], finally: false, skipped: all, over: { status: "False", reason: "Failed", message } }
  return { start: [], finally: false, skipped: all, over: { status: "True", reason: all.length ? "Completed" : "Succeeded", message } }
}

/** What its controller writes on a run beside its condition: the tasks it has, those it left out, and the pipeline as it was. */
export function noteTasks(run: K8sObject, pipeline: K8sObject, taskRuns: K8sObject[], skipped: { name: string; reason: string }[]) {
  const commit = taskRuns.flatMap((t) => t.status?.results ?? []).find((r: { name: string }) => r.name === "commit")
  run.metadata.labels = { ...run.metadata.labels, [PIPELINE]: pipeline.metadata.name }
  run.status = {
    ...run.status,
    childReferences: taskRuns.map((t) => ({ apiVersion: API, kind: "TaskRun", name: t.metadata.name, pipelineTaskName: t.metadata.labels?.[PIPELINE_TASK] })),
    pipelineSpec: structuredClone(pipeline.spec),
    ...(skipped.length ? { skippedTasks: skipped } : {}),
    ...(commit && isOver(run) && !failed(run) ? { results: [commit] } : {}),
  }
}

/** A TaskRun and the pod it runs its Task's steps in, one container for each. */
export function startTask(ctx: BuildCtx, owner: K8sObject | undefined, taskRun: K8sObject | undefined, t: { name: string; task: K8sObject; member: string }, ageMs: number): { taskRun: K8sObject; pod: K8sObject } {
  const at = new Date(Date.now() - ageMs).toISOString()
  const labels = { ...taskRun?.metadata.labels, "app.kubernetes.io/managed-by": "tekton-pipelines", [TASK]: t.task.metadata.name, ...(owner ? { [PIPELINE]: owner.metadata.labels?.[PIPELINE] ?? owner.spec.pipelineRef?.name, [PIPELINE_RUN]: owner.metadata.name, [PIPELINE_TASK]: t.name, "tekton.dev/memberOf": t.member } : {}) }
  const steps: { name: string; image: string }[] = t.task.spec.steps
  const run: K8sObject = taskRun ?? {
    apiVersion: API,
    kind: "TaskRun",
    metadata: meta(ctx, `${owner!.metadata.name}-${t.name}`, owner!.metadata.namespace, ageMs, { ownerReferences: [ownerRef(owner!)] }),
    spec: { serviceAccountName: "default", taskRef: { name: t.task.metadata.name, kind: "Task" }, timeout: "1h0m0s", ...(owner!.spec.workspaces ? { workspaces: [{ name: "source", persistentVolumeClaim: { claimName: `pvc-${owner!.metadata.uid?.slice(0, 10)}` } }] } : {}) },
  }
  run.metadata.labels = labels
  const template = { metadata: { labels: { ...labels, [TASK_RUN]: run.metadata.name } }, spec: { containers: steps.map((s) => ({ name: `step-${s.name}`, image: s.image, resources: { requests: { cpu: "250m", memory: "256Mi" } } })) } }
  const pod = makePod(ctx, run, template, `${run.metadata.name}-pod`, "Running", ageMs)
  pod.spec.restartPolicy = "Never"
  for (const s of pod.status!.containerStatuses) (s.restartCount = 0), delete s.lastState
  run.status = { podName: pod.metadata.name, startTime: at, taskSpec: structuredClone(t.task.spec), steps: steps.map((s) => ({ name: s.name, container: `step-${s.name}`, running: { startedAt: at } })) }
  setRun(run, "Unknown", "Running", "Not all Steps in the Task have finished executing", at)
  return { taskRun: run, pod }
}

/** Ends a TaskRun and its pod, its steps one after another: all of them, or up to the one that `breaks`. */
export function endTask(run: K8sObject, pod: K8sObject, at: string, breaks?: string) {
  const from = Date.parse(run.status!.startTime)
  const steps: { name: string; container: string }[] = run.status!.steps
  const each = (Date.parse(at) - from) / steps.length
  const broke = steps.findIndex((s) => s.name === breaks)
  run.status!.steps = steps.map((s, i) => {
    const code = broke >= 0 && i >= broke ? 1 : 0
    const times = { startedAt: new Date(from + i * each).toISOString(), finishedAt: new Date(from + (i + 1) * each).toISOString() }
    return { name: s.name, container: s.container, terminationReason: !code ? "Completed" : i === broke ? "Error" : "Skipped", terminated: { exitCode: code, reason: code ? "Error" : "Completed", ...times } }
  })
  pod.status = {
    ...pod.status,
    phase: broke >= 0 ? "Failed" : "Succeeded",
    conditions: pod.status!.conditions.map((c: { type: string }) => (c.type === "Ready" || c.type === "ContainersReady" ? { ...c, status: "False", reason: broke >= 0 ? "PodFailed" : "PodCompleted" } : c)),
    containerStatuses: pod.status!.containerStatuses.map((c: { name: string }, i: number) => ({ ...c, ready: false, started: false, state: { terminated: run.status!.steps[i].terminated } })),
  }
  if (broke >= 0) return setRun(run, "False", "StepFailed", `"step-${breaks}" exited with code 1: Error`, at)
  const results = (run.status!.taskSpec.results ?? []).map((r: { name: string }) => ({ name: r.name, type: "string", value: commitOf(run.metadata.uid) }))
  if (results.length) run.status!.results = results
  setRun(run, "True", "Succeeded", "All Steps have completed executing", at)
}

const commitOf = (seed: string | undefined) => rng(`commit/${seed}`).hash(40).replace(/[g-z]/g, (c) => "0123456789abcdef"[c.charCodeAt(0) % 16])

/** How long a task takes, in the seed: the server's are over sooner, for whoever watches. */
const TOOK: Record<string, number> = { "git-clone": 9_000, "go-test": 74_000, lint: 38_000, "build-image": 96_000, notify: 4_000 }

/** What one step printed: written as it ran, nothing by one that didn't. */
export function stepLogs(pod: K8sObject, container: string): string[] {
  const status = pod.status?.containerStatuses?.find((c: { name: string }) => c.name === container)?.state
  const step = container.replace(/^step-/, "")
  const ended = status?.terminated
  const before = pod.spec.containers.slice(0, pod.spec.containers.findIndex((c: { name: string }) => c.name === container)) as { name: string }[]
  const stopped = before.some((b) => pod.status?.containerStatuses?.find((c: { name: string }) => c.name === b.name)?.state?.terminated?.exitCode)
  if (!status || (!ended && !status.running) || stopped) return []
  const from = Date.parse(ended?.startedAt ?? status.running.startedAt)
  const to = ended ? Date.parse(ended.finishedAt) : Date.now()
  const lines = [...(SAID[step] ?? ["Working", "Done"])]
  const said = ended ? [...lines, ...(ended.exitCode ? (BROKE[step] ?? ["Error: exit status 1"]) : [])] : lines.slice(0, Math.max(1, lines.length - 1))
  return said.map((l, i) => `${new Date(from + ((to - from) * (i + 1)) / (said.length + 1)).toISOString()} ${l}`)
}

/** A line of a step still running. */
export const stepLogLine = (container: string, r: Rng, at: string) => `${at} ${r.pick(SAID[container.replace(/^step-/, "")] ?? ["Working"])}`

const SAID: Record<string, string[]> = {
  clone: ["+ git clone --depth 1 --branch main https://github.com/acme/app.git /workspace/source", "Cloning into '/workspace/source'...", "Receiving objects: 100% (1284/1284), 2.41 MiB | 18.20 MiB/s, done.", "Resolving deltas: 100% (612/612), done.", "+ git rev-parse HEAD"],
  test: ["+ go test ./...", "ok  \tacme.io/app/internal/cart\t0.412s", "ok  \tacme.io/app/internal/catalog\t1.077s", "ok  \tacme.io/app/internal/pricing\t0.288s", "ok  \tacme.io/app/internal/stock\t2.140s"],
  coverage: ["+ go tool cover -func=coverage.out", "total:\t\t\t\t(statements)\t81.4%"],
  lint: ["+ golangci-lint run ./...", "level=info msg=\"[config_reader] Used config file .golangci.yml\"", "level=info msg=\"Execution took 31.2s\""],
  build: ["INFO Retrieving image manifest golang:1.26", "INFO Building stage 'golang:1.26' [idx: '0', base-idx: '-1']", "INFO RUN go build -o /out/app ./cmd/app", "INFO Taking snapshot of full filesystem..."],
  push: ["INFO Pushing image to ghcr.io/acme/app", "INFO Pushed ghcr.io/acme/app@sha256:4f1c0a9d"],
  send: ["Posting to #deploys", "HTTP/2 200"],
}
const BROKE: Record<string, string[]> = {
  test: ["--- FAIL: TestCheckoutTotal (0.03s)", "    checkout_test.go:88: total = 41.97, want 39.99", "FAIL", "FAIL\tacme.io/app/internal/checkout\t0.611s"],
  lint: ["internal/ledger/entry.go:112:9: Error return value of `tx.Rollback` is not checked (errcheck)", "1 issues:", "* errcheck: 1"],
}

/** A line of its controller's log, about one of the runs. */
export function tektonLogLine(objects: K8sObject[], r: Rng, at: string): string {
  const runs = objects.filter((o) => isPipelineRun(o) || isTaskRun(o))
  const line = (msg: string, more = {}) => `${at} ${JSON.stringify({ severity: "info", timestamp: at, logger: "tekton-pipelines-controller", caller: "controller/controller.go:550", message: msg, commit: "b1f2c3d", ...more })}`
  if (!runs.length) return line("Starting configuration manager...")
  const o = r.pick(runs)
  const about = { "knative.dev/controller": `github.com.tektoncd.pipeline.pkg.reconciler.${o.kind.toLowerCase()}.Reconciler`, "knative.dev/kind": `tekton.dev.${o.kind}`, "knative.dev/traceid": `${r.hash(8)}-${r.hash(4)}`, "knative.dev/key": `${o.metadata.namespace}/${o.metadata.name}` }
  return line(r.pick([`Reconcile succeeded`, `${o.kind} ${o.metadata.name} status is being set to ${JSON.stringify(succeeded(o)?.reason ?? "")}`, "Successfully reconciled"]), { ...about, duration: `${(r.next() * 40).toFixed(3)}ms` })
}

// ---------------------------------------------------------------- what runs where

const TASKS: { name: string; description: string; steps: { name: string; image: string; script: string }[]; params?: unknown[]; results?: unknown[]; workspaces?: unknown[] }[] = [
  { name: "git-clone", description: "Fetches a revision of a repository into the source workspace.", params: [{ name: "url", type: "string" }, { name: "revision", type: "string", default: "main" }], results: [{ name: "commit", description: "The commit it fetched.", type: "string" }], workspaces: [{ name: "source" }], steps: [{ name: "clone", image: "alpine/git:2.49.1", script: "git clone --depth 1 --branch $(params.revision) $(params.url) $(workspaces.source.path)" }] },
  { name: "go-test", description: "Runs the unit tests, and says how much of the code they cover.", workspaces: [{ name: "source" }], steps: [{ name: "test", image: "golang:1.26", script: "go test -coverprofile=coverage.out ./..." }, { name: "coverage", image: "golang:1.26", script: "go tool cover -func=coverage.out" }] },
  { name: "lint", description: "Checks the code's style and its common mistakes.", workspaces: [{ name: "source" }], steps: [{ name: "lint", image: "golangci/golangci-lint:v2.8.0", script: "golangci-lint run ./..." }] },
  { name: "build-image", description: "Builds the container image, and pushes it.", params: [{ name: "platforms", type: "array", default: ["linux/amd64"] }], workspaces: [{ name: "source" }], steps: [{ name: "build", image: "gcr.io/kaniko-project/executor:v1.24.0", script: "/kaniko/executor --no-push" }, { name: "push", image: "gcr.io/kaniko-project/executor:v1.24.0", script: "/kaniko/executor" }] },
  { name: "notify", description: "Tells the team's channel how it went.", params: [{ name: "status", type: "string" }], steps: [{ name: "send", image: "curlimages/curl:8.16.0", script: "curl -d status=$(params.status) $WEBHOOK" }] },
]
const ref = (name: string) => ({ name, kind: "Task" })
const SOURCE = [{ name: "source", workspace: "source" }]

const BUILD = {
  description: "Tests an application, and publishes its image from main.",
  params: [
    { name: "revision", type: "string", description: "The branch, tag or commit to build.", default: "main" },
    { name: "url", type: "string", description: "The repository." },
    { name: "platforms", type: "array", description: "What to build the image for.", default: ["linux/amd64", "linux/arm64"] },
  ],
  workspaces: [
    { name: "source", description: "Where the code is, for every task." },
    { name: "cache", description: "Go's module cache, kept between runs.", optional: true },
  ],
  results: [{ name: "commit", description: "The commit it built.", value: "$(tasks.clone.results.commit)" }],
  tasks: [
    { name: "clone", taskRef: ref("git-clone"), params: [{ name: "url", value: "$(params.url)" }, { name: "revision", value: "$(params.revision)" }], workspaces: SOURCE },
    { name: "test", taskRef: ref("go-test"), runAfter: ["clone"], workspaces: SOURCE },
    { name: "lint", taskRef: ref("lint"), runAfter: ["clone"], workspaces: SOURCE },
    { name: "image", taskRef: ref("build-image"), runAfter: ["test", "lint"], when: [{ input: "$(params.revision)", operator: "in", values: ["main"] }], params: [{ name: "platforms", value: ["$(params.platforms[*])"] }], workspaces: SOURCE },
  ],
  finally: [{ name: "notify", taskRef: ref("notify"), params: [{ name: "status", value: "$(tasks.status)" }] }],
}

/** A run of the seed: how long ago it was made, and what went on. */
interface Played {
  ago: number
  revision?: string
  /** The task that breaks, and on which of its steps. */
  breaks?: [task: string, step: string]
  /** Still at this task, now. */
  at?: string
  /** Cancelled while at this task. */
  cancelled?: string
}

export function tektonObjects(c: ClusterSeed, shared: BuildCtx): K8sObject[] {
  if (!hasTekton(c)) return []
  // Its own random stream, so nothing seeded after it changes.
  const ctx = { ...shared, r: rng(`${c.name}/tekton`) }
  const out: K8sObject[] = []
  /** So many days ago, never before its cluster was. */
  const made = (days: number) => Math.min(days, c.ageDays - 2) * DAY
  const app = (ns: string, team: string, name: string, repo: string, runs: Played[]) => {
    const labels = { team, "app.kubernetes.io/part-of": repo }
    const have = new Map(out.filter((o) => o.kind === "Task" && o.metadata.namespace === ns).map((o) => [o.metadata.name, o]))
    for (const { name, ...spec } of TASKS) {
      if (have.has(name)) continue
      const task: K8sObject = { apiVersion: API, kind: "Task", metadata: meta(ctx, name, ns, made(80), { labels: { team } }), spec: structuredClone(spec) }
      have.set(name, task)
      out.push(task)
    }
    const pipeline: K8sObject = { apiVersion: API, kind: "Pipeline", metadata: meta(ctx, name, ns, made(74), { labels }), spec: structuredClone(BUILD) }
    out.push(pipeline)
    for (const p of runs) out.push(...play(ctx, pipeline, have, repo, p))
    return have
  }
  if (c.spec.environment === "staging") {
    const tasks = app("storefront", "storefront", "storefront-build", "storefront", [
      { ago: 26 * HOUR },
      { ago: 7 * HOUR, revision: "fix/checkout-total", breaks: ["test", "test"] },
      { ago: 5 * HOUR, revision: "fix/checkout-total" },
      { ago: 3 * MIN, at: "test" },
    ])
    app("payments", "payments", "payments-build", "payments", [
      { ago: 22 * HOUR },
      { ago: 4 * HOUR, cancelled: "test", revision: "spike/ledger-v3" },
      { ago: 42 * MIN, revision: "ledger-rollback", breaks: ["lint", "lint"] },
    ])
    // One by itself, outside any pipeline.
    const alone: K8sObject = { apiVersion: API, kind: "TaskRun", metadata: meta(ctx, "lint-x7k2p", "storefront", 90 * MIN, { labels: { team: "storefront" } }), spec: { serviceAccountName: "default", taskRef: ref("lint"), timeout: "1h0m0s", workspaces: [{ name: "source", emptyDir: {} }] } }
    const { taskRun, pod } = startTask(ctx, undefined, alone, { name: "lint", task: tasks.get("lint")!, member: "" }, 90 * MIN)
    endTask(taskRun, pod, new Date(Date.now() - 90 * MIN + TOOK.lint).toISOString())
    out.push(taskRun, pod)
  } else {
    app("payments", "payments", "payments-build", "payments", [{ ago: 2 * DAY }, { ago: 3 * HOUR, revision: "ledger-rollback" }])
    // It names a Task nobody made here.
    const e2e: K8sObject = { apiVersion: API, kind: "Pipeline", metadata: meta(ctx, "payments-e2e", "payments", 6 * DAY, { labels: { team: "payments" } }), spec: { description: "Runs the end-to-end tests against this cluster.", tasks: [{ name: "e2e", taskRef: ref("playwright") }] } }
    const run: K8sObject = { apiVersion: API, kind: "PipelineRun", metadata: meta(ctx, "payments-e2e-9v4tz", "payments", 50 * MIN, { generateName: "payments-e2e-", labels: { [PIPELINE]: "payments-e2e" } }), spec: { pipelineRef: { name: "payments-e2e" }, taskRunTemplate: { serviceAccountName: "default" }, timeouts: { pipeline: "1h0m0s" } } }
    refuse(run, new Date(Date.now() - 50 * MIN).toISOString(), "CouldntGetTask", missingTask(run, "payments-e2e", "playwright"))
    out.push(e2e, run)
  }
  return out
}

export const missingTask = (run: K8sObject, pipeline: string, task: string) => `Pipeline ${run.metadata.namespace}/${pipeline} can't be Run; it contains Tasks that don't exist: Couldn't retrieve Task "${task}": tasks.tekton.dev "${task}" not found`

/** A run that never started, for what it names. */
export function refuse(run: K8sObject, at: string, reason: string, message: string) {
  run.status = { startTime: at }
  setRun(run, "False", reason, message, at)
}

/** Plays a run through to where it stands, each round's tasks together. */
function play(ctx: BuildCtx, pipeline: K8sObject, tasks: Map<string, K8sObject>, repo: string, p: Played): K8sObject[] {
  const start = Date.now() - p.ago
  const name = pipeline.metadata.name
  const run: K8sObject = {
    apiVersion: API,
    kind: "PipelineRun",
    metadata: meta(ctx, `${name}-${ctx.r.hash(5)}`, pipeline.metadata.namespace, p.ago, { generateName: `${name}-`, labels: { [PIPELINE]: name } }),
    spec: {
      pipelineRef: { name },
      params: [{ name: "url", value: `https://github.com/acme/${repo}.git` }, { name: "revision", value: p.revision ?? "main" }],
      workspaces: [{ name: "source", volumeClaimTemplate: { spec: { accessModes: ["ReadWriteOnce"], resources: { requests: { storage: "1Gi" } } } } }],
      taskRunTemplate: { serviceAccountName: "default" },
      timeouts: { pipeline: "1h0m0s" },
    },
    status: { startTime: new Date(start).toISOString() },
  }
  const out: K8sObject[] = [run]
  const taskRuns: K8sObject[] = []
  let now = start
  for (;;) {
    const next = nextOf(run, pipeline, taskRuns)
    if (next.over) {
      setRun(run, next.over.status, next.over.reason, next.over.message, new Date(now).toISOString())
      noteTasks(run, pipeline, taskRuns, next.skipped)
      return out
    }
    let until = now
    let held = false
    for (const t of next.start) {
      const { taskRun, pod } = startTask(ctx, run, undefined, { name: t.name, task: tasks.get(t.taskRef.name)!, member: next.finally ? "finally" : "tasks" }, Date.now() - now)
      taskRuns.push(taskRun)
      out.push(taskRun)
      if (p.cancelled === t.name) {
        // Its pod goes with it.
        run.spec.status = "Cancelled"
        until = Math.max(until, now + 21_000)
        cancelTask(taskRun, new Date(now + 21_000).toISOString(), true)
        continue
      }
      out.push(pod)
      if (p.at === t.name) {
        held = true
        continue
      }
      const end = now + Math.round(TOOK[t.taskRef.name] * (0.85 + ctx.r.next() * 0.3))
      endTask(taskRun, pod, new Date(Math.min(end, Date.now())).toISOString(), p.breaks?.[0] === t.name ? p.breaks[1] : undefined)
      until = Math.max(until, end)
    }
    if (held) {
      running(run, new Date(now).toISOString(), taskRuns, pipeline)
      noteTasks(run, pipeline, taskRuns, [])
      return out
    }
    now = until
  }
}

/** Says how far a run has got, while it runs. */
export function running(run: K8sObject, at: string, taskRuns: K8sObject[], pipeline: K8sObject) {
  const done = taskRuns.filter(isOver)
  const broken = done.filter(failed).length
  const told = { Cancelled: "Cancelled", CancelledRunFinally: "CancelledRunningFinally", StoppedRunFinally: "StoppedRunningFinally" }[String(run.spec.status)]
  setRun(run, "Unknown", told ?? (broken ? "PipelineRunStopping" : "Running"), `Tasks Completed: ${done.length} (Failed: ${broken}, Cancelled 0), Incomplete: ${Math.max(0, pipeline.spec.tasks.length - done.length)}, Skipped: 0`, at)
}

export function cancelTask(run: K8sObject, at: string, byRun: boolean) {
  run.spec.status = "TaskRunCancelled"
  run.status!.steps = run.status!.steps.map((s: { name: string; container: string; running?: { startedAt: string } }) => ({ name: s.name, container: s.container, terminationReason: "TaskRunCancelled", terminated: { exitCode: 1, reason: "TaskRunCancelled", startedAt: s.running?.startedAt, finishedAt: at } }))
  setRun(run, "False", "TaskRunCancelled", `TaskRun "${run.metadata.name}" was cancelled.${byRun ? " TaskRun cancelled as the PipelineRun it belongs to has been cancelled." : ""}`, at)
}
