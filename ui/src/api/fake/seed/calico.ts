// Calico on prod-us, the Tigera operator's install: the CNI on VXLAN, its API
// server, and policy in tiers. The security tier blocks a threat feed and the
// instance metadata service for apps, then passes on; the platform tier lets
// every pod reach DNS; the teams' own policies (Calico's beside Kubernetes')
// are in the default tier. Every node has an automatic host endpoint, an old
// IP pool is disabled while it drains, and a staged policy previews locking
// down the storefront's egress.

import type { K8sObject } from "../../types"
import { meta, type BuildCtx } from "../objects"
import { ago, DAY, rng } from "../rand"
import type { ClusterSeed } from "./fleet"

export const CALICO_NS = "calico-system"
const API = "projectcalico.org/v3"
const OPERATOR_API = "operator.tigera.io/v1"
const VERSION = "v3.30.3"

export function calicoObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!c.namespaces.some((n) => n.name === CALICO_NS)) return []
  const t: BuildCtx = { ...ctx, r: rng(`calico:${c.name}`) }
  const age = Math.max(2, c.ageDays - 1) * DAY
  const out: K8sObject[] = []
  const obj = (kind: string, name: string, namespace: string | undefined, spec: object, extra: { labels?: Record<string, string>; ageMs?: number } = {}): K8sObject => {
    const o: K8sObject = { apiVersion: API, kind, metadata: meta(t, name, namespace, extra.ageMs ?? t.r.int(5, 200) * DAY, extra.labels ? { labels: extra.labels } : {}), spec }
    out.push(o)
    return o
  }
  const condition = (type: string, status: string, reason: string, message = "") => ({ type, status, reason, message, lastTransitionTime: ago(t.r.int(1, 30) * DAY), observedGeneration: 2 })

  // The operator's install, and how each of its components is doing.
  out.push({
    apiVersion: OPERATOR_API,
    kind: "Installation",
    metadata: meta(t, "default", undefined, age),
    spec: {
      variant: "Calico",
      kubernetesProvider: "EKS",
      cni: { type: "Calico", ipam: { type: "Calico" } },
      calicoNetwork: { bgp: "Disabled", ipPools: [{ name: "default-ipv4-ippool", cidr: "172.16.0.0/16", encapsulation: "VXLAN", natOutgoing: "Enabled", blockSize: 26, nodeSelector: "all()" }] },
    },
    status: { variant: "Calico", calicoVersion: VERSION, mtu: 8951, conditions: [condition("Ready", "True", "AllObjectsAvailable", "All Objects are available")] },
  })
  for (const name of ["apiserver", "calico", "ippools"]) {
    out.push({
      apiVersion: OPERATOR_API,
      kind: "TigeraStatus",
      metadata: meta(t, name, undefined, age),
      spec: {},
      status: { conditions: [condition("Available", "True", "AllObjectsAvailable", "All Objects Available"), condition("Progressing", "False", "AllObjectsAvailable", "All objects available"), condition("Degraded", "False", "AllObjectsAvailable", "All objects available")] },
    })
  }
  out.push({ apiVersion: API, kind: "FelixConfiguration", metadata: meta(t, "default", undefined, age), spec: { bpfEnabled: false, logSeverityScreen: "Info", reportingInterval: "0s", flowLogsFlushInterval: "15s", vxlanVNI: 4096 } })
  out.push({ apiVersion: API, kind: "BGPConfiguration", metadata: meta(t, "default", undefined, age), spec: { nodeToNodeMeshEnabled: false, logSeverityScreen: "Info", asNumber: 64512 } })

  obj("IPPool", "default-ipv4-ippool", undefined, { cidr: "172.16.0.0/16", blockSize: 26, ipipMode: "Never", vxlanMode: "Always", natOutgoing: true, nodeSelector: "all()", allowedUses: ["Workload", "Tunnel"] }, { ageMs: age })
  // The range the cluster started on, emptied as pods move off it.
  obj("IPPool", "legacy-ipv4-ippool", undefined, { cidr: "10.244.0.0/16", blockSize: 26, ipipMode: "Never", vxlanMode: "Always", natOutgoing: true, nodeSelector: "all()", disabled: true, allowedUses: ["Workload", "Tunnel"] }, { ageMs: age })

  // Tiers, in order: Kubernetes' admin policies first, then the platform's, the teams', the baseline's.
  const tier = (name: string, order: number | undefined, defaultAction: "Deny" | "Pass") => obj("Tier", name, undefined, { ...(order !== undefined ? { order } : {}), defaultAction }, { ageMs: age })
  tier("kube-admin", 1_000, "Pass")
  tier("security", 10_000, "Deny")
  tier("platform", 20_000, "Deny")
  tier("default", 1_000_000, "Deny")
  tier("kube-baseline", 10_000_000, "Pass")

  obj("GlobalNetworkSet", "threat-feed-blocklist", undefined, { nets: ["45.83.64.0/22", "103.216.220.0/23", "185.220.100.0/22", "194.26.29.0/24"] }, { labels: { feed: "blocklist", "feeds.acme.io/source": "spamhaus-drop" } })
  obj("GlobalNetworkSet", "instance-metadata", undefined, { nets: ["169.254.169.254/32", "fd00:ec2::254/128"] }, { labels: { role: "imds" } })

  const appNamespaces = "projectcalico.org/name not in {'kube-system', 'calico-system', 'calico-apiserver', 'tigera-operator'}"
  obj("GlobalNetworkPolicy", "security.block-threat-feeds", undefined, {
    tier: "security",
    order: 10,
    selector: "all()",
    types: ["Ingress", "Egress"],
    ingress: [{ action: "Deny", source: { selector: "feed == 'blocklist'" } }],
    egress: [{ action: "Deny", destination: { selector: "feed == 'blocklist'" } }],
  })
  obj("GlobalNetworkPolicy", "security.deny-instance-metadata", undefined, {
    tier: "security",
    order: 20,
    namespaceSelector: appNamespaces,
    types: ["Egress"],
    egress: [{ action: "Log", destination: { selector: "role == 'imds'" } }, { action: "Deny", destination: { selector: "role == 'imds'" } }],
  })
  obj("GlobalNetworkPolicy", "security.pass", undefined, { tier: "security", order: 1000, selector: "all()", types: ["Ingress", "Egress"], ingress: [{ action: "Pass" }], egress: [{ action: "Pass" }] })
  obj("GlobalNetworkPolicy", "platform.allow-dns", undefined, {
    tier: "platform",
    order: 100,
    selector: "all()",
    types: ["Egress"],
    egress: [
      { action: "Allow", protocol: "UDP", destination: { namespaceSelector: "projectcalico.org/name == 'kube-system'", selector: "k8s-app == 'kube-dns'", ports: [53] } },
      { action: "Allow", protocol: "TCP", destination: { namespaceSelector: "projectcalico.org/name == 'kube-system'", selector: "k8s-app == 'kube-dns'", ports: [53] } },
    ],
  })
  obj("GlobalNetworkPolicy", "platform.pass", undefined, { tier: "platform", order: 1000, selector: "all()", types: ["Ingress", "Egress"], ingress: [{ action: "Pass" }], egress: [{ action: "Pass" }] })
  obj("GlobalNetworkPolicy", "default.allow-node-health", undefined, {
    tier: "default",
    order: 50,
    selector: "has(kubernetes-host)",
    types: ["Ingress"],
    applyOnForward: false,
    ingress: [{ action: "Allow", protocol: "TCP", source: { nets: ["10.0.0.0/16"] }, destination: { ports: [10250, 9091] } }],
  })

  // Host endpoints kube-controllers made for each node, so policy covers the hosts too.
  for (const node of objs.filter((o) => o.kind === "Node")) {
    const ip = node.status?.addresses?.find((a: { type: string }) => a.type === "InternalIP")?.address
    obj("HostEndpoint", `${node.metadata.name}-auto-hep`, undefined, { node: node.metadata.name, interfaceName: "*", expectedIPs: ip ? [ip] : [], profiles: ["projectcalico-default-allow"] }, {
      labels: { ...node.metadata.labels, "kubernetes-host": "", "projectcalico.org/created-by": "calico-kube-controllers" },
      ageMs: Math.max(DAY, Date.now() - new Date(node.metadata.creationTimestamp!).getTime()),
    })
  }

  if (objs.some((o) => o.kind === "Namespace" && o.metadata.name === "payments")) {
    obj("NetworkSet", "stripe-api", "payments", { nets: ["3.18.12.63/32", "3.130.192.231/32", "13.235.14.237/32", "13.235.122.149/32", "18.211.135.69/32", "35.154.171.200/32"] }, { labels: { provider: "stripe" } })
    obj("NetworkPolicy", "default.payments-api-egress", "payments", {
      tier: "default",
      order: 100,
      selector: "app == 'payments-api'",
      types: ["Egress"],
      egress: [
        { action: "Allow", protocol: "TCP", destination: { selector: "provider == 'stripe'", ports: [443] } },
        { action: "Allow", protocol: "TCP", destination: { selector: "cnpg.io/cluster == 'payments-db'", ports: [5432] } },
        { action: "Deny" },
      ],
    })
  }
  if (objs.some((o) => o.kind === "Namespace" && o.metadata.name === "storefront")) {
    obj("NetworkPolicy", "default.storefront-api-ingress", "storefront", {
      tier: "default",
      order: 100,
      selector: "app == 'storefront-api'",
      types: ["Ingress"],
      ingress: [
        { action: "Allow", protocol: "TCP", source: { selector: "app == 'storefront-web'" }, destination: { ports: [8080] } },
        { action: "Allow", protocol: "TCP", source: { namespaceSelector: "projectcalico.org/name == 'ingress-nginx'" }, destination: { ports: [8080] } },
      ],
    })
    // Previewed before it's enforced: what it would deny shows in flow logs.
    out.push({
      apiVersion: API,
      kind: "StagedNetworkPolicy",
      metadata: meta(t, "default.storefront-egress-lockdown", "storefront", 2 * DAY),
      spec: {
        stagedAction: "Set",
        tier: "default",
        order: 200,
        selector: "app.kubernetes.io/part-of == 'storefront'",
        types: ["Egress"],
        egress: [{ action: "Allow", destination: { namespaceSelector: "projectcalico.org/name == 'storefront'" } }, { action: "Allow", destination: { namespaceSelector: "projectcalico.org/name == 'payments'", ports: [8080] }, protocol: "TCP" }],
      },
    })
  }
  return out
}
