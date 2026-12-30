// Cilium as the CNI on staging and dev: a CiliumNode for every node, an
// endpoint for every pod it networks (a pod still starting waits for its
// identity), an identity for every set of labels, and the policies. Cluster
// wide, every pod may reach DNS, none the instance metadata service, and the
// hosts take SSH only from the office. In the namespaces, the storefront's API
// takes only its web's GETs and cart POSTs (L7), payments' API reaches Stripe
// by name, and on staging someone's policy for Elasticsearch has a CIDR Cilium
// rejects. Load balancers take addresses from a pool of Cilium's own.

import type { K8sObject } from "../../types"
import { meta, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng } from "../rand"
import type { ClusterSeed } from "./fleet"

const API = "cilium.io/v2"

export const hasCilium = (c: ClusterSeed) => c.namespaces.some((n) => n.name === "kube-system" && n.workloads.some((w) => w.name === "cilium"))

/** Labels the endpoint's identity is made of: the pod's, minus what changes with every rollout. */
const IGNORED = new Set(["pod-template-hash", "controller-revision-hash", "statefulset.kubernetes.io/pod-name", "pod-template-generation", "batch.kubernetes.io/controller-uid", "batch.kubernetes.io/job-name", "controller-uid", "job-name"])

export function ciliumObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!hasCilium(c)) return []
  const t: BuildCtx = { ...ctx, r: rng(`cilium:${c.name}`) }
  const out: K8sObject[] = []
  const valid = (age: number, ok = true, message = "Policy validation succeeded") => ({
    conditions: [{ type: "Valid", status: ok ? "True" : "False", message, lastTransitionTime: ago(age - MIN) }],
  })

  // A CiliumNode beside each Node, each with its own pod CIDR.
  const nodes = objs.filter((o) => o.kind === "Node")
  nodes.forEach((node, i) => {
    const internal = node.status?.addresses?.find((a: { type: string }) => a.type === "InternalIP")?.address ?? `10.128.0.${i + 2}`
    const age = Math.max(HOUR, Date.now() - new Date(node.metadata.creationTimestamp!).getTime())
    out.push({
      apiVersion: API,
      kind: "CiliumNode",
      metadata: meta(t, node.metadata.name, undefined, age, {
        labels: node.metadata.labels,
        ownerReferences: [{ apiVersion: "v1", kind: "Node", name: node.metadata.name, uid: node.metadata.uid! }],
      }),
      spec: {
        addresses: [
          { type: "InternalIP", ip: internal },
          { type: "CiliumInternalIP", ip: `10.0.${i}.${t.r.int(2, 250)}` },
        ],
        ipam: { podCIDRs: [`10.0.${i}.0/24`] },
        health: { ipv4: `10.0.${i}.${t.r.int(2, 250)}` },
        encryption: {},
        "instance-id": node.spec?.providerID ?? node.metadata.name,
      },
      status: { ipam: { "operator-status": {} } },
    })
  })

  const nodeIP = new Map(out.filter((o) => o.kind === "CiliumNode").map((n) => [n.metadata.name, n.spec.addresses[0].ip as string]))

  // An identity for each distinct set of labels, an endpoint for each pod with an address.
  const identities = new Map<string, { id: number; labels: string[] }>()
  let next = 10_000 + t.r.int(0, 2_000)
  for (const pod of objs.filter((o) => o.kind === "Pod" && o.spec?.nodeName && !o.spec?.hostNetwork)) {
    const ns = pod.metadata.namespace!
    const labels = Object.entries(pod.metadata.labels ?? {}).filter(([k]) => !IGNORED.has(k))
    const security = [...labels.map(([k, v]) => `k8s:${k}=${v}`), `k8s:io.kubernetes.pod.namespace=${ns}`, `k8s:io.cilium.k8s.policy.serviceaccount=${pod.spec.serviceAccountName ?? "default"}`, "k8s:io.cilium.k8s.policy.cluster=default"].sort()
    const key = security.join(",")
    let identity = identities.get(key)
    if (!identity) {
      identity = { id: next++, labels: security }
      identities.set(key, identity)
      out.push({
        apiVersion: API,
        kind: "CiliumIdentity",
        metadata: meta(t, String(identity.id), undefined, t.r.int(1, 30) * DAY, {
          labels: { ...Object.fromEntries(labels), "io.kubernetes.pod.namespace": ns, "io.cilium.k8s.policy.serviceaccount": pod.spec.serviceAccountName ?? "default", "io.cilium.k8s.policy.cluster": "default" },
        }),
        "security-labels": Object.fromEntries(security.map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])),
      })
    }
    const starting = !pod.status?.podIP
    const ports = (pod.spec.containers ?? []).flatMap((x: { ports?: { name?: string; containerPort: number; protocol?: string }[] }) => x.ports ?? [])
    out.push({
      apiVersion: API,
      kind: "CiliumEndpoint",
      metadata: meta(t, pod.metadata.name, ns, Math.max(MIN, Date.now() - new Date(pod.metadata.creationTimestamp!).getTime()), {
        labels: pod.metadata.labels,
        ownerReferences: [{ apiVersion: "v1", kind: "Pod", name: pod.metadata.name, uid: pod.metadata.uid! }],
      }),
      status: {
        id: t.r.int(1, 4_000),
        state: starting ? "waiting-for-identity" : "ready",
        ...(starting ? {} : { identity: { id: identity.id, labels: identity.labels } }),
        networking: { addressing: starting ? [] : [{ ipv4: pod.status.podIP }], node: nodeIP.get(pod.spec.nodeName) ?? pod.status?.hostIP },
        encryption: {},
        "named-ports": ports.filter((p: { name?: string }) => p.name).map((p: { name?: string; containerPort: number; protocol?: string }) => ({ name: p.name, port: p.containerPort, protocol: p.protocol ?? "TCP" })),
        policy: {
          ingress: { enforcing: ["storefront", "search"].includes(ns), state: ["storefront", "search"].includes(ns) ? "enforcing" : "non-enforcing" },
          egress: { enforcing: true, state: "enforcing" },
        },
      },
    })
  }

  const dns = { toEndpoints: [{ matchLabels: { "k8s:io.kubernetes.pod.namespace": "kube-system", "k8s:k8s-app": "kube-dns" } }], toPorts: [{ ports: [{ port: "53", protocol: "ANY" }], rules: { dns: [{ matchPattern: "*" }] } }] }
  const policyAge = Math.max(2, c.ageDays - 3) * DAY
  const ccnp = (name: string, spec: object, age = policyAge) => out.push({ apiVersion: API, kind: "CiliumClusterwideNetworkPolicy", metadata: meta(t, name, undefined, age), spec, status: valid(age) })
  ccnp("allow-kube-dns", { description: "Every pod may resolve names through kube-dns, which Cilium's DNS proxy sees for toFQDNs rules.", endpointSelector: {}, egress: [dns] })
  ccnp("deny-instance-metadata", { description: "No pod reaches the cloud's metadata server and the node's credentials.", endpointSelector: { matchExpressions: [{ key: "k8s:io.kubernetes.pod.namespace", operator: "NotIn", values: ["kube-system"] }] }, egressDeny: [{ toCIDR: ["169.254.169.254/32"] }] })
  ccnp("host-firewall", {
    description: "The nodes take SSH from the office only, and everything from inside the cluster.",
    nodeSelector: {},
    ingress: [{ fromEntities: ["cluster", "health", "remote-node"] }, { fromCIDR: ["192.168.0.0/16", "10.8.0.0/16"], toPorts: [{ ports: [{ port: "22", protocol: "TCP" }] }] }],
  })

  const cnp = (name: string, namespace: string, spec: object, status = valid(policyAge)) => {
    if (!objs.some((o) => o.kind === "Namespace" && o.metadata.name === namespace)) return
    out.push({ apiVersion: API, kind: "CiliumNetworkPolicy", metadata: meta(t, name, namespace, policyAge, { labels: { team: `team-${namespace}` } }), spec, status })
  }
  cnp("api-from-web", "storefront", {
    description: "The storefront's API takes its web's catalogue reads and cart writes, and nothing else.",
    endpointSelector: { matchLabels: { app: "storefront-api" } },
    ingress: [
      {
        fromEndpoints: [{ matchLabels: { app: "storefront-web" } }],
        toPorts: [{ ports: [{ port: "8080", protocol: "TCP" }], rules: { http: [{ method: "GET", path: "/api/.*" }, { method: "POST", path: "/api/cart(/.*)?" }] } }],
      },
    ],
  })
  cnp("cache-from-api", "storefront", {
    endpointSelector: { matchLabels: { app: "storefront-cache" } },
    ingress: [{ fromEndpoints: [{ matchLabels: { app: "storefront-api" } }], toPorts: [{ ports: [{ port: "6379", protocol: "TCP" }] }] }],
  })
  cnp("stripe-egress", "payments", {
    description: "Payments' API reaches Stripe by name, its database, and DNS.",
    endpointSelector: { matchLabels: { app: "payments-api" } },
    egress: [
      { toFQDNs: [{ matchName: "api.stripe.com" }, { matchPattern: "*.stripe.network" }], toPorts: [{ ports: [{ port: "443", protocol: "TCP" }] }] },
      { toEndpoints: [{ matchLabels: { "cnpg.io/cluster": "payments-db" } }], toPorts: [{ ports: [{ port: "5432", protocol: "TCP" }] }] },
      dns,
    ],
  })
  if (c.spec.environment === "staging") {
    cnp(
      "es-from-office",
      "search",
      {
        description: "Let the search team query Elasticsearch from the VPN.",
        endpointSelector: { matchLabels: { app: "elasticsearch" } },
        ingress: [{ fromCIDR: ["10.8.0.0/33"], toPorts: [{ ports: [{ port: "9200", protocol: "TCP" }] }] }],
      },
      valid(policyAge, false, 'Invalid CiliumNetworkPolicy spec: invalid CIDR address: 10.8.0.0/33'),
    )
  }

  // Load balancer addresses from Cilium's own IPAM.
  const lbServices = objs.filter((o) => o.kind === "Service" && o.apiVersion === "v1" && o.spec?.type === "LoadBalancer").length
  const pool = c.spec.provider === "kind" ? { name: "kind", blocks: [{ start: "172.18.255.200", stop: "172.18.255.250" }], total: 51 } : { name: "public", blocks: [{ cidr: "34.140.80.0/28" }], total: 16 }
  const poolAge = Math.max(2, c.ageDays - 2) * DAY
  out.push({
    apiVersion: API,
    kind: "CiliumLoadBalancerIPPool",
    metadata: meta(t, pool.name, undefined, poolAge),
    spec: { blocks: pool.blocks, disabled: false, serviceSelector: {} },
    status: {
      conditions: [
        { type: "cilium.io/IPsTotal", status: "Unknown", reason: "noreason", message: String(pool.total), lastTransitionTime: ago(poolAge) },
        { type: "cilium.io/IPsAvailable", status: "Unknown", reason: "noreason", message: String(pool.total - lbServices), lastTransitionTime: ago(poolAge) },
        { type: "cilium.io/IPsUsed", status: "Unknown", reason: "noreason", message: String(lbServices), lastTransitionTime: ago(poolAge) },
        { type: "cilium.io/PoolConflict", status: "False", reason: "resolved", message: "", lastTransitionTime: ago(poolAge) },
      ],
    },
  })
  return out
}
