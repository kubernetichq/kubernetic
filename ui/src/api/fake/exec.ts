import type { ExecSession, K8sObject } from "../types"
import { rng } from "./rand"

/** Images built without a shell (distroless, scratch): exec fails as it does on a real cluster. */
const SHELL_LESS = [
  /^ghcr\.io\/fluxcd\//,
  /^quay\.io\/jetstack\//,
  /^ghcr\.io\/kyverno\//,
  /^ghcr\.io\/open-telemetry\//,
  /^openpolicyagent\/gatekeeper/,
  /^mirror\.gcr\.io\/aquasec\/trivy-operator/,
  /^quay\.io\/argoproj\/(argo-rollouts|workflow-controller|argocli|argoexec)/,
  /^ghcr\.io\/tektoncd\//,
  /^quay\.io\/metallb\/(controller|speaker):/,
  /^gcr\.io\/knative-releases\//,
  /^ghcr\.io\/external-secrets\//,
  /^ghcr\.io\/cloudnative-pg\/cloudnative-pg:/,
  /^ghcr\.io\/kubernetic\//,
  /^xpkg\.crossplane\.io\//,
  /prometheus-operator|kube-state-metrics|metrics-server|coredns/,
]

type Dir = { [name: string]: Dir | string }

interface Shell {
  name: "bash" | "sh"
  user: string
  home: string
  env: Record<string, string>
  fs: Dir
  processes: string[]
}

const SA_TOKEN = "eyJhbGciOiJSUzI1NiIsImtpZCI6IjdGdVd4In0.eyJhdWQiOlsiaHR0cHM6Ly9rdWJlcm5ldGVzLmRlZmF1bHQuc3ZjIl19.Tn4v…"

function shellFor(pod: K8sObject, container: string): Shell {
  const r = rng(`${pod.metadata.uid}/${container}/exec`)
  const c = pod.spec.containers.find((x: { name: string }) => x.name === container) ?? pod.spec.containers[0]
  const image: string = c?.image ?? ""
  const alpine = /alpine|redis|grafana|prometheus|alertmanager|node-exporter|pgbouncer/.test(image)
  const ours = image.startsWith("ghcr.io/acme/")
  const user = ours ? "app" : image.includes("postgres") ? "postgres" : "root"
  const home = ours ? "/app" : user === "postgres" ? "/var/lib/postgresql" : "/root"
  const ns = pod.metadata.namespace ?? "default"
  const env: Record<string, string> = {
    PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    HOSTNAME: pod.metadata.name,
    HOME: home,
    TERM: "xterm-256color",
    KUBERNETES_SERVICE_HOST: "10.96.0.1",
    KUBERNETES_SERVICE_PORT: "443",
    KUBERNETES_PORT: "tcp://10.96.0.1:443",
  }
  for (const e of (c?.env ?? []) as { name: string; value?: string; valueFrom?: unknown }[]) env[e.name] = e.value ?? r.hash(24)

  const bin = image.split("/").pop()!.split(":")[0]
  const main = [...(c?.command ?? []), ...(c?.args ?? [])].join(" ")
  const pid1 = image.includes("envoyproxy/envoy")
    ? "envoy -c /etc/envoy/envoy.yaml --service-cluster payments"
    : image.includes("nginx")
    ? "nginx: master process nginx -g daemon off;"
    : image.includes("redis")
      ? "redis-server *:6379"
      : image.includes("postgres")
        ? "postgres -D /var/lib/postgresql/data"
        : main || `/usr/local/bin/${bin}`

  const fs: Dir = {
    bin: {},
    etc: {
      hostname: `${pod.metadata.name}\n`,
      hosts: `127.0.0.1\tlocalhost\n${pod.status?.podIP ?? "10.244.0.12"}\t${pod.metadata.name}\n`,
      "resolv.conf": `search ${ns}.svc.cluster.local svc.cluster.local cluster.local\nnameserver 10.96.0.10\noptions ndots:5\n`,
      "os-release": alpine
        ? `NAME="Alpine Linux"\nID=alpine\nVERSION_ID=3.22.1\nPRETTY_NAME="Alpine Linux v3.22"\n`
        : `PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"\nNAME="Debian GNU/Linux"\nVERSION_ID="12"\nID=debian\n`,
    },
    proc: {},
    tmp: {},
    usr: { local: { bin: {} } },
    var: {
      run: {
        secrets: {
          "kubernetes.io": {
            serviceaccount: { namespace: ns, token: SA_TOKEN, "ca.crt": "-----BEGIN CERTIFICATE-----\nMIIDBTCCAe2gAwIBAgIIU0wZ…\n-----END CERTIFICATE-----\n" },
          },
        },
      },
    },
  }
  if (ours) fs.app = { [bin]: "\u007fELF…", "config.yaml": `server:\n  port: 8080\nlog:\n  level: info\n` }
  if (user === "postgres") (fs.var as Dir).lib = { postgresql: { data: { PG_VERSION: "17\n", "postgresql.conf": "shared_buffers = 256MB\nmax_connections = 200\n" } } }
  if (user === "root") fs.root = {}
  return { name: alpine ? "sh" : "bash", user, home, env, fs, processes: [pid1] }
}

const resolve = (cwd: string, path: string, home: string): string => {
  const parts = (path.startsWith("/") ? path : path.startsWith("~") ? home + path.slice(1) : `${cwd}/${path}`).split("/")
  const out: string[] = []
  for (const p of parts) {
    if (!p || p === ".") continue
    if (p === "..") out.pop()
    else out.push(p)
  }
  return `/${out.join("/")}`
}

function lookup(fs: Dir, path: string): Dir | string | undefined {
  let node: Dir | string | undefined = fs
  for (const p of path.split("/").filter(Boolean)) node = typeof node === "object" ? node[p] : undefined
  return node
}

/** An interactive shell in a pod's container: echo, line editing and history, as over a TTY. */
export function fakeExec(pod: K8sObject, container: string): ExecSession {
  const dataListeners = new Set<(d: string) => void>()
  const exitListeners = new Set<(code: number) => void>()
  let closed = false
  // Set as the process ends; `closed` waits for its last output to go out.
  let ended = false
  // Output reaches the page a moment later, as it would over the wire.
  const pending: string[] = []
  const emit = (d: string) =>
    setTimeout(() => {
      if (closed) return
      if (dataListeners.size) dataListeners.forEach((l) => l(d))
      else pending.push(d)
    }, 0)
  const exit = (code: number) => {
    ended = true
    setTimeout(() => {
      if (closed) return
      closed = true
      exitListeners.forEach((l) => l(code))
    }, 0)
  }

  const session: ExecSession = {
    write: (data) => void (!ended && input(data)),
    resize: () => {},
    close: () => void (closed = true),
    onData: (l) => {
      dataListeners.add(l)
      pending.splice(0).forEach((d) => l(d))
      return () => dataListeners.delete(l)
    },
    onExit: (l) => (exitListeners.add(l), () => exitListeners.delete(l)),
  }

  const image: string = pod.spec.containers.find((x: { name: string }) => x.name === container)?.image ?? ""
  if (SHELL_LESS.some((re) => re.test(image))) {
    emit(`OCI runtime exec failed: exec failed: unable to start container process: exec: "/bin/sh": stat /bin/sh: no such file or directory: unknown\r\n`)
    exit(126)
    return session
  }

  const sh = shellFor(pod, container)
  let cwd = sh.home
  let line = ""
  const history: string[] = []
  let back = 0
  const prompt = () => (sh.name === "bash" ? `${sh.user}@${pod.metadata.name}:${cwd === sh.home ? "~" : cwd}${sh.user === "root" ? "#" : "$"} ` : `${cwd === sh.home ? "~" : cwd} ${sh.user === "root" ? "#" : "$"} `)
  const notFound = (cmd: string) => (sh.name === "bash" ? `bash: ${cmd}: command not found` : `sh: ${cmd}: not found`)
  const expand = (s: string) => s.replace(/\$\{?(\w+)\}?/g, (_, v: string) => (v === "PWD" ? cwd : (sh.env[v] ?? "")))

  const commands: Record<string, (args: string[]) => string | number | void> = {
    help: () => "Available: ls cd pwd cat echo env printenv hostname whoami id ps uname date clear exit",
    pwd: () => cwd,
    cd: ([p = sh.home]) => {
      const to = resolve(cwd, p, sh.home)
      const node = lookup(sh.fs, to)
      if (typeof node !== "object") return `${sh.name}: cd: ${p}: ${node === undefined ? "No such file or directory" : "Not a directory"}`
      cwd = to
    },
    ls: (args) => {
      const long = args.some((a) => /^-\w*l/.test(a))
      const all = args.some((a) => /^-\w*a/.test(a))
      const paths = args.filter((a) => !a.startsWith("-"))
      return (paths.length ? paths : ["."])
        .map((p) => {
          const node = lookup(sh.fs, resolve(cwd, p, sh.home))
          if (node === undefined) return `ls: cannot access '${p}': No such file or directory`
          const entries = typeof node === "string" ? [[p, node] as const] : Object.entries(node).sort(([a], [b]) => a.localeCompare(b))
          const names = [...(all && typeof node === "object" ? [".", ".."] : []), ...entries.map(([n]) => n)]
          if (!long) return names.join("  ")
          return names
            .map((n) => {
              const v = typeof node === "object" ? node[n] : node
              const dir = v === undefined || typeof v === "object"
              return `${dir ? "drwxr-xr-x" : "-rw-r--r--"} 1 ${sh.user.padEnd(8)} ${sh.user.padEnd(8)} ${String(dir ? 4096 : v.length).padStart(5)} Sep 22 09:14 ${n}`
            })
            .join("\r\n")
        })
        .join("\r\n")
    },
    cat: (args) =>
      args
        .map((p) => {
          const node = lookup(sh.fs, resolve(cwd, p, sh.home))
          if (node === undefined) return `cat: ${p}: No such file or directory`
          if (typeof node === "object") return `cat: ${p}: Is a directory`
          return node.replace(/\n$/, "").replace(/\n/g, "\r\n")
        })
        .join("\r\n"),
    echo: (args) => args.join(" "),
    env: () => Object.entries(sh.env).map(([k, v]) => `${k}=${v}`).join("\r\n"),
    printenv: (args) => (args.length ? args.map((a) => sh.env[a] ?? "").join("\r\n") : commands.env([])),
    hostname: () => pod.metadata.name,
    whoami: () => sh.user,
    id: () => (sh.user === "root" ? "uid=0(root) gid=0(root) groups=0(root)" : `uid=1000(${sh.user}) gid=1000(${sh.user}) groups=1000(${sh.user})`),
    ps: () => ["PID   USER     COMMAND", ...[...sh.processes, sh.name, "ps"].map((p, i) => `${String(i === 0 ? 1 : 40 + i * 7).padStart(5)} ${sh.user.padEnd(8)} ${p}`)].join("\r\n"),
    uname: (args) => (args.includes("-a") ? `Linux ${pod.metadata.name} 6.8.0-1027-gke #31-Ubuntu SMP x86_64 GNU/Linux` : "Linux"),
    date: () => new Date().toUTCString().replace("GMT", "UTC"),
    clear: () => "\x1b[2J\x1b[3J\x1b[H",
    exit: ([code = "0"]) => Number(code) || 0,
  }

  function run(text: string) {
    const [cmd, ...args] = expand(text.trim()).split(/\s+/)
    if (!cmd) return emit(prompt())
    history.push(text.trim())
    const f = commands[cmd]
    const out = f ? f(args) : notFound(cmd)
    if (typeof out === "number") {
      emit("exit\r\n")
      return exit(out)
    }
    emit(out === undefined || out === "" ? prompt() : out.startsWith("\x1b") ? out + prompt() : `${out}\r\n${prompt()}`)
  }

  /** Swaps the line being edited for another, e.g. from history. */
  const replaceLine = (next: string) => {
    emit(`\r\x1b[K${prompt()}${next}`)
    line = next
  }

  function input(data: string) {
    for (let i = 0; i < data.length; i++) {
      const ch = data[i]
      if (ch === "\x1b") {
        const seq = /^\x1b\[[0-9;]*[A-Za-z~]/.exec(data.slice(i))?.[0] ?? ch
        i += seq.length - 1
        if (seq === "\x1b[A" && back < history.length) replaceLine(history[history.length - ++back])
        else if (seq === "\x1b[B" && back > 0) replaceLine(--back ? history[history.length - back] : "")
        continue
      }
      if (ch === "\r" || ch === "\n") {
        emit("\r\n")
        const text = line
        line = ""
        back = 0
        run(text)
        if (ended) return
      } else if (ch === "\x7f" || ch === "\b") {
        if (line) {
          line = line.slice(0, -1)
          emit("\b \b")
        }
      } else if (ch === "\x03") {
        emit("^C\r\n" + prompt())
        line = ""
      } else if (ch === "\x04") {
        if (!line) {
          emit("exit\r\n")
          return exit(0)
        }
      } else if (ch === "\x0c") {
        emit(`\x1b[2J\x1b[H${prompt()}${line}`)
      } else if (ch >= " ") {
        line += ch
        emit(ch)
      }
    }
  }

  emit(prompt())
  return session
}
