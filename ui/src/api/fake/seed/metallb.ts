// MetalLB on the edge cluster: k3s in a shop's back room, with no cloud to give
// its LoadBalancer Services an address. Two pools: `shop-floor`, a few
// addresses of the shop's own network announced by ARP, and `routed`, given to
// what asks for it and announced by BGP to the two switches on the rack. A few
// things are off so the UI has something to show: the shop's pool is full, so
// the signage's Service waits for an address, and one switch doesn't answer.
//
// Addresses aren't made up: the small allocator below gives them, and the fake
// server runs it again when a pool or a Service changes.

import type { K8sObject } from "../../types"
import { makeEndpointSlice, makeEvent, meta, ownerRef, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng } from "../rand"
import type { ClusterSeed } from "./fleet"

export const METALLB_NS = "metallb-system"
const V1BETA1 = "metallb.io/v1beta1"
export const FROM_POOL = "metallb.io/ip-allocated-from-pool"
const ASKED_POOL = "metallb.io/address-pool"
/** The switch that doesn't answer. */
const SILENT_PEER = "10.20.0.3"

export const isMetallb = (o: K8sObject) => o.apiVersion.startsWith("metallb.io/")
export const isAddressPool = (o: K8sObject) => o.kind === "IPAddressPool" && isMetallb(o)
const isPeer = (o: K8sObject) => o.kind === "BGPPeer" && isMetallb(o)
export const hasMetallb = (c: ClusterSeed) => c.namespaces.some((n) => n.name === METALLB_NS)

// ---------------------------------------------------------------- addresses

const toNumber = (ip: string): number | undefined => {
  const parts = ip.split(".")
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255)) return undefined
  return parts.reduce((n, p) => n * 256 + Number(p), 0)
}
const toAddress = (n: number) => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join(".")

/** An IPv4 range or CIDR, first and last; undefined for anything else. */
function rangeOf(text: string): [number, number] | undefined {
  const [from, to] = text.split("-").map((s) => s.trim())
  if (to !== undefined) {
    const [a, b] = [toNumber(from), toNumber(to)]
    return a !== undefined && b !== undefined && a <= b ? [a, b] : undefined
  }
  const [ip, bits] = text.split("/")
  const n = toNumber(ip)
  if (n === undefined || !/^\d{1,2}$/.test(bits ?? "") || Number(bits) > 32) return undefined
  const size = 2 ** (32 - Number(bits))
  return [n - (n % size), n - (n % size) + size - 1]
}

const isV6 = (text: string) => text.includes(":")
const rangesOf = (pool: K8sObject) => ((pool.spec?.addresses ?? []) as string[]).flatMap((a) => rangeOf(a) ?? [])
const pairs = (flat: number[]) => flat.flatMap((n, i) => (i % 2 ? [] : [[n, flat[i + 1]] as [number, number]]))
/** `.0` and `.255`, which `avoidBuggyIPs` leaves out. */
const isBuggy = (n: number) => n % 256 === 0 || n % 256 === 255

function* addressesOf(pool: K8sObject): Generator<number> {
  for (const [a, b] of pairs(rangesOf(pool))) for (let n = a; n <= b; n++) if (!pool.spec.avoidBuggyIPs || !isBuggy(n)) yield n
}

function sizeOf(pool: K8sObject): number {
  return pairs(rangesOf(pool)).reduce((sum, [a, b]) => {
    if (!pool.spec.avoidBuggyIPs) return sum + b - a + 1
    let buggy = 0
    for (let block = a - (a % 256); block <= b; block += 256) buggy += [block, block + 255].filter((n) => n >= a && n <= b).length
    return sum + b - a + 1 - buggy
  }, 0)
}

/** How many IPv6 addresses its CIDRs hold. The fake's Services are IPv4, so none is ever given. */
const sizeOfV6 = (pool: K8sObject) =>
  ((pool.spec?.addresses ?? []) as string[]).filter(isV6).reduce((sum, a) => Math.min(Number.MAX_SAFE_INTEGER, sum + (a.includes("/") ? 2 ** (128 - Number(a.split("/")[1])) : 1)), 0)

const holds = (pool: K8sObject, ip: string) => {
  const n = toNumber(ip)
  return n !== undefined && pairs(rangesOf(pool)).some(([a, b]) => n >= a && n <= b) && !(pool.spec.avoidBuggyIPs && isBuggy(n))
}

/** What MetalLB's webhook turns away. */
export function metallbDenial(o: K8sObject, objs: K8sObject[]): string | undefined {
  if (!isMetallb(o)) return undefined
  const denied = (why: string) => `admission webhook "${o.kind.toLowerCase()}validationwebhook.metallb.io" denied the request: ${why}`
  if (o.metadata.namespace !== METALLB_NS) return denied(`resource must be created in ${METALLB_NS} namespace`)
  if (!isAddressPool(o)) return undefined
  const name = o.metadata.name
  for (const text of (o.spec?.addresses ?? []) as string[]) {
    if (isV6(text)) continue
    const range = rangeOf(text)
    if (!range) return denied(`parsing address pool ${name}: invalid CIDR "${text}" in pool "${name}": invalid CIDR "${text}"`)
    for (const other of objs.filter((p) => isAddressPool(p) && p.metadata.name !== name)) {
      const taken = ((other.spec.addresses ?? []) as string[]).find((a) => ((r) => r && r[0] <= range[1] && r[1] >= range[0])(rangeOf(a)))
      if (taken) return denied(`CIDR "${text}" in pool "${name}" overlaps with already defined CIDR "${taken}"`)
    }
  }
  return undefined
}

// ---------------------------------------------------------------- the controller

const isBalanced = (o: K8sObject) => o.kind === "Service" && o.apiVersion === "v1" && o.spec?.type === "LoadBalancer" && !o.spec.loadBalancerClass
const addressOf = (svc: K8sObject): string | undefined => svc.status?.loadBalancer?.ingress?.[0]?.ip
const nameOf = (o: K8sObject) => `${o.metadata.namespace}/${o.metadata.name}`

/** Whether a pool may give this Service an address without being asked for by name. */
function serves(pool: K8sObject, svc: K8sObject): boolean {
  const namespaces = pool.spec.serviceAllocation?.namespaces as string[] | undefined
  return !namespaces?.length || namespaces.includes(svc.metadata.namespace!)
}

export interface Allocation {
  svc: K8sObject
  ip?: string
  pool?: string
  /** Why it got none, as the controller's event says it. */
  error?: string
}

/** The address of each LoadBalancer Service: the one it has while its pool still holds it, else the first free one. */
export function allocate(objs: K8sObject[]): Allocation[] {
  const pools = objs.filter(isAddressPool)
  const services = objs.filter(isBalanced)
  const taken = new Set<string>()
  const kept = new Map<K8sObject, Allocation>()
  for (const svc of services) {
    const ip = addressOf(svc)
    const asked = svc.metadata.annotations?.[ASKED_POOL]
    const pool = ip ? pools.find((p) => holds(p, ip) && serves(p, svc) && (!asked || asked === p.metadata.name)) : undefined
    if (!ip || !pool || taken.has(ip)) continue
    taken.add(ip)
    kept.set(svc, { svc, ip, pool: pool.metadata.name })
  }
  return services.map((svc) => {
    const has = kept.get(svc)
    if (has) return has
    const failed = (why: string): Allocation => ({ svc, error: `Failed to allocate IP for "${nameOf(svc)}": ${why}` })
    const asked = svc.metadata.annotations?.[ASKED_POOL]
    if (asked && !pools.some((p) => p.metadata.name === asked)) return failed(`unknown pool "${asked}"`)
    const from = pools
      .filter((p) => (asked ? p.metadata.name === asked : p.spec.autoAssign !== false) && serves(p, svc))
      .sort((a, b) => (a.spec.serviceAllocation?.priority || Infinity) - (b.spec.serviceAllocation?.priority || Infinity) || 0)
    for (const p of from) {
      for (const n of addressesOf(p)) {
        const ip = toAddress(n)
        if (taken.has(ip)) continue
        taken.add(ip)
        return { svc, ip, pool: p.metadata.name }
      }
    }
    return failed("no available IPs")
  })
}

export function addressPoolStatus(pool: K8sObject, allocations: Allocation[]) {
  const assigned = allocations.filter((a) => a.pool === pool.metadata.name).length
  return { assignedIPv4: assigned, assignedIPv6: 0, availableIPv4: sizeOf(pool) - assigned, availableIPv6: sizeOfV6(pool) }
}

/** How many IPv4 addresses a pool holds. */
export const poolSize = sizeOf

/** Whether an advertisement announces a pool: by name, by its labels, or every pool when it says neither. */
function announces(ad: K8sObject, pool: K8sObject): boolean {
  const names = (ad.spec?.ipAddressPools ?? []) as string[]
  const selectors = (ad.spec?.ipAddressPoolSelectors ?? []) as { matchLabels?: Record<string, string> }[]
  if (!names.length && !selectors.length) return true
  return names.includes(pool.metadata.name) || selectors.some((s) => Object.entries(s.matchLabels ?? {}).every(([k, v]) => pool.metadata.labels?.[k] === v))
}

/** What the speakers say they announce: a Service by ARP from one node, by BGP from every one. */
export function serviceStatuses(ctx: BuildCtx, objs: K8sObject[], allocations: Allocation[]): K8sObject[] {
  const speakers = objs.filter((o) => o.kind === "Pod" && o.metadata.namespace === METALLB_NS && o.metadata.labels?.["app.kubernetes.io/component"] === "speaker")
  const nodes = [...ctx.nodes].sort()
  return allocations.flatMap(({ svc, pool: name }, i) => {
    const pool = objs.find((o) => isAddressPool(o) && o.metadata.name === name)
    if (!pool || !nodes.length) return []
    const age = Math.max(0, Date.now() - Date.parse(svc.metadata.creationTimestamp!))
    const status = (kind: string, prefix: string, node: string, more: Record<string, unknown>): K8sObject => {
      const speaker = speakers.find((p) => p.spec.nodeName === node)
      return {
        apiVersion: V1BETA1,
        kind,
        metadata: meta(ctx, `${prefix}-${ctx.r.hash(5)}`, METALLB_NS, age, {
          labels: { "metallb.io/node": node, "metallb.io/service-name": svc.metadata.name, "metallb.io/service-namespace": svc.metadata.namespace! },
          ...(speaker ? { ownerReferences: [ownerRef(speaker)] } : {}),
        }),
        spec: {},
        status: { node, serviceName: svc.metadata.name, serviceNamespace: svc.metadata.namespace, ...more },
      }
    }
    const l2 = objs.find((o) => o.kind === "L2Advertisement" && isMetallb(o) && announces(o, pool))
    const bgp = objs.find((o) => o.kind === "BGPAdvertisement" && isMetallb(o) && announces(o, pool))
    const only = (bgp?.spec.peers ?? []) as string[]
    const peers = objs.filter((o) => isPeer(o) && (!only.length || only.includes(o.metadata.name))).map((o) => o.metadata.name)
    return [
      ...(l2 ? [status("ServiceL2Status", "l2", nodes[i % nodes.length], l2.spec.interfaces?.length ? { interfaces: l2.spec.interfaces.map((name: string) => ({ name })) } : {})] : []),
      ...(bgp && peers.length ? nodes.map((n) => status("ServiceBGPStatus", "bgp", n, { peers })) : []),
    ]
  })
}

/** Each node's session with each router, as FRR on the node says it is. */
export function sessionStates(ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  return objs.filter(isPeer).flatMap((peer) =>
    [...ctx.nodes].sort().map((node) => {
      const frr = objs.find((o) => o.kind === "Pod" && o.metadata.namespace === METALLB_NS && o.metadata.labels?.["app.kubernetes.io/component"] === "frr-k8s" && o.spec.nodeName === node)
      return {
        apiVersion: "frrk8s.metallb.io/v1beta1",
        kind: "BGPSessionState",
        metadata: meta(ctx, `${node}-${ctx.r.hash(5)}`, METALLB_NS, Math.max(0, Date.now() - Date.parse(peer.metadata.creationTimestamp!)), {
          labels: { "frrk8s.metallb.io/node": node, "frrk8s.metallb.io/peer": peer.spec.peerAddress },
          ...(frr ? { ownerReferences: [ownerRef(frr)] } : {}),
        }),
        spec: {},
        status: { node, peer: peer.spec.peerAddress, bgpStatus: peer.spec.peerAddress === SILENT_PEER ? "Active" : "Established", bfdStatus: "N/A" },
      }
    }),
  )
}

// ---------------------------------------------------------------- the seed

export function metallbObjects(c: ClusterSeed, shared: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!hasMetallb(c)) return []
  // On its own random stream, so the draws it takes don't reshuffle the cluster.
  const ctx = { ...shared, r: rng(`${c.name}/metallb`) }
  const age = 21 * DAY
  const obj = (kind: string, name: string, ageMs: number, spec: Record<string, unknown>, labels?: Record<string, string>, version = "v1beta1"): K8sObject => ({
    apiVersion: `metallb.io/${version}`,
    kind,
    metadata: meta(ctx, name, METALLB_NS, ageMs, labels ? { labels } : {}),
    spec,
  })
  const pools = [
    obj("IPAddressPool", "shop-floor", age, { addresses: ["192.168.40.240-192.168.40.242"], autoAssign: true, avoidBuggyIPs: false }, { "acme.io/network": "shop" }),
    obj("IPAddressPool", "routed", age, { addresses: ["10.90.0.0/28", "fd00:90::/124"], autoAssign: false, avoidBuggyIPs: true, serviceAllocation: { priority: 10, namespaces: ["storefront"] } }),
  ]
  const peer = (name: string, peerAddress: string) => obj("BGPPeer", name, age - HOUR, { myASN: 64500, peerASN: 64501, peerAddress, peerPort: 179, holdTime: "1m30s", keepaliveTime: "30s" }, undefined, "v1beta2")
  const out: K8sObject[] = [
    ...pools,
    obj("L2Advertisement", "shop-floor", age, { ipAddressPools: ["shop-floor"], interfaces: ["eth0"] }),
    obj("BGPAdvertisement", "routed", age, { ipAddressPools: ["routed"], peers: ["switch-a", "switch-b"], aggregationLength: 32, aggregationLengthV6: 128, localPref: 100, communities: ["64500:100"] }),
    peer("switch-a", "10.20.0.2"),
    peer("switch-b", SILENT_PEER),
  ]

  // Traefik is how the shop reaches the cluster; the rest are Services of the storefront's own.
  const traefik = objs.find((o) => o.kind === "Service" && o.apiVersion === "v1" && o.metadata.namespace === "traefik" && o.metadata.name === "traefik")
  if (traefik) {
    traefik.spec.type = "LoadBalancer"
    traefik.spec.ports = [
      { name: "web", port: 80, targetPort: 8000, protocol: "TCP" },
      { name: "websecure", port: 443, targetPort: 8443, protocol: "TCP" },
    ]
  }
  const balanced = (name: string, app: string, port: number, ageMs: number, pool?: string) => {
    const pods = objs.filter((o) => o.kind === "Pod" && o.metadata.namespace === "storefront" && o.metadata.labels?.app === app)
    const svc: K8sObject = {
      apiVersion: "v1",
      kind: "Service",
      metadata: meta(ctx, name, "storefront", ageMs, { labels: { app, team: "team-storefront" }, ...(pool ? { annotations: { [ASKED_POOL]: pool } } : {}) }),
      spec: {
        type: "LoadBalancer",
        selector: { app },
        clusterIP: `10.96.${ctx.r.int(0, 255)}.${ctx.r.int(2, 254)}`,
        ports: [{ name: "http", port, targetPort: 8080, nodePort: ctx.r.int(30000, 32767), protocol: "TCP" }],
      },
      status: { loadBalancer: {} },
    }
    out.push(svc, makeEndpointSlice(ctx, svc, pods))
  }
  balanced("tills", "storefront-api", 8443, 20 * DAY)
  balanced("price-tags", "storefront-api", 8080, 12 * DAY)
  balanced("partners", "storefront-api", 443, 9 * DAY, "routed")
  balanced("signage", "storefront-web", 80, 3 * HOUR)

  const everything = [...objs, ...out]
  const allocations = allocate(everything)
  for (const a of allocations) {
    const made = Date.now() - Date.parse(a.svc.metadata.creationTimestamp!)
    if (a.ip) {
      applyAllocation(a)
      if (made < DAY) out.push(makeEvent(ctx, a.svc, "Normal", "IPAllocated", `Assigned IP ["${a.ip}"]`, { ageMs: made, source: "metallb-controller" }))
    } else out.push(makeEvent(ctx, a.svc, "Warning", "AllocationFailed", a.error!, { count: 14, ageMs: 4 * MIN, firstAgeMs: made, source: "metallb-controller" }))
  }
  for (const p of pools) p.status = addressPoolStatus(p, allocations)
  out.push(...serviceStatuses(ctx, everything, allocations), ...sessionStates(ctx, everything))
  for (const [name, type] of [["controller", "poolReconcilerValid"], ...ctx.nodes.map((n) => [`speaker-${n}`, "configReconcilerValid"])]) {
    out.push({
      apiVersion: V1BETA1,
      kind: "ConfigurationState",
      metadata: meta(ctx, name, METALLB_NS, age),
      spec: {},
      status: { result: "Valid", conditions: [{ type, status: "True", reason: "Reconciled", message: "", lastTransitionTime: ago(age) }] },
    })
  }
  return out
}

/** Writes an address on its Service, as the controller does, or takes away the one it can't keep. Says whether anything changed. */
export function applyAllocation({ svc, ip, pool }: Allocation): boolean {
  if (addressOf(svc) === ip && svc.metadata.annotations?.[FROM_POOL] === pool) return false
  svc.status = { ...svc.status, loadBalancer: ip ? { ingress: [{ ip, ipMode: "VIP" }] } : {} }
  const { [FROM_POOL]: _was, ...annotations } = svc.metadata.annotations ?? {}
  void _was
  svc.metadata.annotations = { ...annotations, ...(pool ? { [FROM_POOL]: pool } : {}) }
  return true
}
