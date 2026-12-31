// Gateway API on the clusters that run Envoy Gateway: one shared Gateway
// with an HTTPS listener per public host, the HTTPRoutes that replace each
// Ingress while the apps move off ingress-nginx, and TLS passthrough to each
// Postgres cluster by SNI. Envoy's own policies add Google sign-in to the
// internal tools and a body limit to payments. One route on prod-eu points at
// a Service that doesn't exist, so the UI has something to show.

import type { K8sObject } from "../../types"
import { meta, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, rng } from "../rand"
import type { ClusterSeed } from "./fleet"

export const GATEWAY_NS = "envoy-gateway-system"
const GW = { group: "gateway.networking.k8s.io", kind: "Gateway", name: "main", namespace: GATEWAY_NS }
const CONTROLLER = "gateway.envoyproxy.io/gatewayclass-controller"

const cond = (type: string, ok: boolean, reason: string, message: string, at: string) => ({ type, status: ok ? "True" : "False", reason, message, lastTransitionTime: at, observedGeneration: 1 })

/** A route's status as the Gateway reports it, for the listener it attached to. */
const routeStatus = (sectionName: string, at: string, missing?: string) => ({
  parents: [
    {
      parentRef: { ...GW, sectionName },
      controllerName: CONTROLLER,
      conditions: [
        cond("Accepted", true, "Accepted", "Route is accepted", at),
        missing
          ? cond("ResolvedRefs", false, "BackendNotFound", `Failed to process route rule 0 backendRef 0: service ${missing} not found.`, at)
          : cond("ResolvedRefs", true, "ResolvedRefs", "Resolved all the Object references for the Route", at),
      ],
    },
  ],
})

const policyStatus = (sectionName: string, at: string) => ({
  ancestors: [{ ancestorRef: { ...GW, sectionName }, controllerName: CONTROLLER, conditions: [cond("Accepted", true, "Accepted", "Policy has been accepted.", at)] }],
})

const listenerName = (host: string) => `https-${host.replaceAll(".", "-")}`

export function gatewayObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!c.namespaces.some((n) => n.name === GATEWAY_NS)) return []
  // Its own random stream, so adding it doesn't change what the other seeds generate.
  const g: BuildCtx = { ...ctx, r: rng(`gateway:${c.name}`) }
  const r = g.r
  const age = Math.max(2, c.ageDays - 30) * DAY
  const out: K8sObject[] = []
  const ingresses = objs.filter((o) => o.kind === "Ingress")
  const postgres = objs.filter((o) => o.kind === "Cluster" && o.apiVersion.startsWith("postgresql.cnpg.io/"))
  const ip = `34.${r.int(20, 160)}.${r.int(0, 255)}.${r.int(2, 254)}`

  out.push({
    apiVersion: "gateway.networking.k8s.io/v1",
    kind: "GatewayClass",
    metadata: meta(g, "eg", undefined, age),
    spec: { controllerName: CONTROLLER },
    status: { conditions: [cond("Accepted", true, "Accepted", "Valid GatewayClass", ago(age))] },
  })

  const hosts = ingresses.map((i) => ({ ing: i, host: i.spec.rules[0].host as string }))
  const listeners = [
    { name: "http", protocol: "HTTP", port: 80, allowedRoutes: { namespaces: { from: "All" } } },
    ...hosts.map(({ ing, host }) => ({
      name: listenerName(host),
      hostname: host,
      protocol: "HTTPS",
      port: 443,
      tls: { mode: "Terminate", certificateRefs: [{ group: "", kind: "Secret", name: `${ing.metadata.name}-tls`, namespace: ing.metadata.namespace }] },
      allowedRoutes: { namespaces: { from: "All" } },
    })),
    ...(postgres.length
      ? [{ name: "tls-postgres", hostname: `*.pg.${c.name}.acme.io`, protocol: "TLS", port: 5432, tls: { mode: "Passthrough" }, allowedRoutes: { namespaces: { from: "All" }, kinds: [{ kind: "TLSRoute" }] } }]
      : []),
  ]
  // attachedRoutes is counted once the routes exist, at the end.
  const gateway: K8sObject = {
    apiVersion: "gateway.networking.k8s.io/v1",
    kind: "Gateway",
    metadata: meta(g, GW.name, GATEWAY_NS, age),
    spec: { gatewayClassName: "eg", listeners },
    status: {
      addresses: [{ type: "IPAddress", value: ip }],
      conditions: [cond("Accepted", true, "Accepted", "The Gateway has been scheduled by Envoy Gateway", ago(age)), cond("Programmed", true, "Programmed", "Address assigned to the Gateway, 1/1 envoy replicas available", ago(r.int(1, 30) * HOUR))],
      listeners: listeners.map((l) => ({
        name: l.name,
        attachedRoutes: 0,
        supportedKinds: [{ group: "gateway.networking.k8s.io", kind: l.protocol === "TLS" ? "TLSRoute" : "HTTPRoute" }],
        conditions: [cond("Accepted", true, "Accepted", "Listener has been successfully translated", ago(age)), cond("Programmed", true, "Programmed", "Sending translated listener configuration to the data plane", ago(age))],
      })),
    },
  }
  out.push(gateway)

  const route =(name: string, ns: string, host: string, backend: string, port: number, missing = false) => {
    const at = ago(r.int(1, 20) * DAY)
    const o: K8sObject = {
      apiVersion: "gateway.networking.k8s.io/v1",
      kind: "HTTPRoute",
      metadata: meta(g, name, ns, r.int(5, 60) * DAY, { labels: { app: backend } }),
      spec: {
        parentRefs: [{ ...GW, sectionName: listenerName(host) }],
        hostnames: [host],
        rules: [{ matches: [{ path: { type: "PathPrefix", value: "/" } }], backendRefs: [{ group: "", kind: "Service", name: backend, port, weight: 1 }] }],
      },
      status: routeStatus(listenerName(host), at, missing ? backend : undefined),
    }
    out.push(o)
    return o
  }
  for (const { ing, host } of hosts) {
    const svc = objs.find((o) => o.kind === "Service" && o.apiVersion === "v1" && o.metadata.namespace === ing.metadata.namespace && o.metadata.name === ing.metadata.name)
    route(ing.metadata.name, ing.metadata.namespace!, host, ing.metadata.name, svc?.spec.ports?.[0]?.port ?? 80)
  }
  // A preview whose Service was never deployed.
  if (c.name === "prod-eu-west-1" && hosts.some((h) => h.ing.metadata.namespace === "storefront")) {
    route("storefront-preview", "storefront", "shop.acme.io", "storefront-web-preview", 80, true)
  }

  // Google sign-in in front of the internal tools; the apps sign users in themselves.
  for (const { ing, host } of hosts.filter((h) => ["argocd", "kubernetic-system", "monitoring"].includes(h.ing.metadata.namespace!))) {
    out.push({
      apiVersion: "gateway.envoyproxy.io/v1alpha1",
      kind: "SecurityPolicy",
      metadata: meta(g, `${ing.metadata.name}-oidc`, ing.metadata.namespace, r.int(5, 60) * DAY),
      spec: {
        targetRefs: [{ group: "gateway.networking.k8s.io", kind: "HTTPRoute", name: ing.metadata.name }],
        oidc: {
          provider: { issuer: "https://accounts.google.com" },
          clientID: "1234567890-acme.apps.googleusercontent.com",
          clientSecret: { group: "", kind: "Secret", name: "oidc-client-secret" },
          redirectURL: `https://${host}/oauth2/callback`,
          logoutPath: "/oauth2/logout",
          cookieDomain: "acme.io",
          scopes: ["openid", "email", "profile"],
        },
      },
      status: policyStatus(listenerName(host), ago(r.int(1, 20) * DAY)),
    })
  }
  for (const { ing, host } of hosts.filter((h) => h.ing.metadata.namespace === "payments")) {
    out.push({
      apiVersion: "gateway.envoyproxy.io/v1alpha1",
      kind: "BackendTrafficPolicy",
      metadata: meta(g, `${ing.metadata.name}-limits`, "payments", r.int(5, 60) * DAY),
      spec: {
        targetRefs: [{ group: "gateway.networking.k8s.io", kind: "HTTPRoute", name: ing.metadata.name }],
        requestBuffer: { limit: "1Mi" },
        retry: { numRetries: 2, retryOn: { triggers: ["connect-failure", "retriable-status-codes"], httpStatusCodes: [503] } },
        timeout: { http: { requestTimeout: "15s" } },
      },
      status: policyStatus(listenerName(host), ago(r.int(1, 20) * DAY)),
    })
  }
  out.push({
    apiVersion: "gateway.envoyproxy.io/v1alpha1",
    kind: "ClientTrafficPolicy",
    metadata: meta(g, "client-ip-preservation", GATEWAY_NS, age),
    spec: { targetRefs: [{ group: "gateway.networking.k8s.io", kind: "Gateway", name: GW.name }], clientIPDetection: { xForwardedFor: { numTrustedHops: 1 } } },
    status: policyStatus("http", ago(age)),
  })

  // Postgres by SNI, straight to each cluster's primary.
  for (const pg of postgres) {
    const host = `${pg.metadata.name}.${pg.metadata.namespace}.pg.${c.name}.acme.io`
    out.push({
      apiVersion: "gateway.networking.k8s.io/v1",
      kind: "TLSRoute",
      metadata: meta(g, `${pg.metadata.name}-pg`, pg.metadata.namespace, r.int(5, 60) * DAY),
      spec: {
        parentRefs: [{ ...GW, sectionName: "tls-postgres" }],
        hostnames: [host],
        rules: [{ backendRefs: [{ group: "", kind: "Service", name: `${pg.metadata.name}-rw`, port: 5432, weight: 1 }] }],
      },
      status: routeStatus("tls-postgres", ago(r.int(1, 20) * DAY)),
    })
  }

  const routes = out.filter((o) => o.kind === "HTTPRoute" || o.kind === "TLSRoute")
  for (const l of gateway.status.listeners) {
    l.attachedRoutes = routes.filter((o) => o.spec.parentRefs[0].sectionName === l.name).length
  }
  return out
}
