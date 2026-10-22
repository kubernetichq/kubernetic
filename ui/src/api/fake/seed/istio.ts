// Istio meshing prod-eu: one ingress gateway for the public hosts, mTLS
// required mesh-wide (the storefront's Redis takes plain text on its port),
// and the storefront's API split by subset, nine tenths to stable and one to
// the canary. Payments' API takes only the storefront's charges, with a JWT,
// and reaches Stripe through a ServiceEntry; its namespace is held to what it
// names. A VirtualService for a payments gateway that was never made is what
// istiod's analysis flags.

import type { K8sObject } from "../../types"
import { meta, type BuildCtx } from "../objects"
import { DAY, rng } from "../rand"
import type { ClusterSeed } from "./fleet"

export const ISTIO_NS = "istio-system"
const NETWORKING = "networking.istio.io/v1"
const SECURITY = "security.istio.io/v1"
const TELEMETRY = "telemetry.istio.io/v1"

export function istioObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!c.namespaces.some((n) => n.name === ISTIO_NS)) return []
  const t: BuildCtx = { ...ctx, r: rng(`istio:${c.name}`) }
  const out: K8sObject[] = []
  const has = (ns: string) => c.namespaces.some((n) => n.name === ns)
  const obj = (apiVersion: string, kind: string, name: string, namespace: string, spec: object, status?: object): K8sObject => {
    const o: K8sObject = { apiVersion, kind, metadata: meta(t, name, namespace, t.r.int(3, 90) * DAY), spec, ...(status ? { status } : {}) }
    out.push(o)
    return o
  }
  const host = (ns: string, name: string) => objs.find((o) => o.kind === "Ingress" && o.metadata.namespace === ns && o.metadata.name === name)?.spec.rules[0].host as string | undefined
  const shop = host("storefront", "storefront-web") ?? "shop.acme.io"
  const pay = host("payments", "payments-api") ?? "pay.acme.io"

  obj(NETWORKING, "Gateway", "public", ISTIO_NS, {
    selector: { istio: "ingressgateway" },
    servers: [
      { port: { number: 443, name: "https", protocol: "HTTPS" }, hosts: [shop, pay], tls: { mode: "SIMPLE", credentialName: "public-tls", minProtocolVersion: "TLSV1_2" } },
      { port: { number: 80, name: "http", protocol: "HTTP" }, hosts: ["*"], tls: { httpsRedirect: true } },
    ],
  })
  obj(SECURITY, "PeerAuthentication", "default", ISTIO_NS, { mtls: { mode: "STRICT" } })
  obj(TELEMETRY, "Telemetry", "mesh-default", ISTIO_NS, {
    accessLogging: [{ providers: [{ name: "envoy" }], filter: { expression: "response.code >= 400" } }],
    tracing: [{ providers: [{ name: "otel-tracing" }], randomSamplingPercentage: 1 }],
  })

  if (has("storefront")) {
    obj(NETWORKING, "VirtualService", "storefront", "storefront", {
      hosts: [shop],
      gateways: [`${ISTIO_NS}/public`],
      http: [
        {
          name: "api",
          match: [{ uri: { prefix: "/api" } }],
          route: [
            { destination: { host: "storefront-api", subset: "stable", port: { number: 8080 } }, weight: 90 },
            { destination: { host: "storefront-api", subset: "canary", port: { number: 8080 } }, weight: 10 },
          ],
          timeout: "10s",
          retries: { attempts: 3, perTryTimeout: "2s", retryOn: "5xx,reset,connect-failure" },
        },
        { name: "web", route: [{ destination: { host: "storefront-web", port: { number: 8080 } } }], headers: { response: { set: { "strict-transport-security": "max-age=31536000" } } } },
      ],
    })
    obj(NETWORKING, "DestinationRule", "storefront-api", "storefront", {
      host: "storefront-api",
      trafficPolicy: {
        loadBalancer: { simple: "LEAST_REQUEST" },
        connectionPool: { tcp: { maxConnections: 200 }, http: { http2MaxRequests: 1000, maxRequestsPerConnection: 100 } },
        outlierDetection: { consecutive5xxErrors: 5, interval: "30s", baseEjectionTime: "60s", maxEjectionPercent: 50 },
      },
      subsets: [
        { name: "stable", labels: { track: "stable" } },
        { name: "canary", labels: { track: "canary" } },
      ],
    })
    obj(SECURITY, "PeerAuthentication", "storefront-cache", "storefront", {
      selector: { matchLabels: { app: "storefront-cache" } },
      mtls: { mode: "STRICT" },
      portLevelMtls: { 6379: { mode: "PERMISSIVE" } },
    })
    obj(SECURITY, "RequestAuthentication", "storefront-api", "storefront", {
      selector: { matchLabels: { app: "storefront-api" } },
      jwtRules: [{ issuer: "https://auth.acme.io", jwksUri: "https://auth.acme.io/.well-known/jwks.json", forwardOriginalToken: true }],
    })
  }

  if (has("payments")) {
    obj(NETWORKING, "VirtualService", "payments-api", "payments", {
      hosts: ["payments-api"],
      http: [{ route: [{ destination: { host: "payments-api", port: { number: 8080 } } }], timeout: "5s", retries: { attempts: 2, perTryTimeout: "2s", retryOn: "connect-failure,refused-stream" } }],
    })
    // Its gateway was never made: istiod's analysis says so.
    obj(
      NETWORKING,
      "VirtualService",
      "payments-public",
      "payments",
      { hosts: [pay], gateways: [`${ISTIO_NS}/payments-gw`], http: [{ match: [{ uri: { prefix: "/v1" } }], route: [{ destination: { host: "payments-api", port: { number: 8080 } } }] }] },
      {
        observedGeneration: "1",
        validationMessages: [{ type: { code: "IST0101", name: "ReferencedResourceNotFound" }, level: "Error", documentationUrl: "https://istio.io/latest/docs/reference/config/analysis/ist0101/", message: `Referenced gateway not found: "${ISTIO_NS}/payments-gw"` }],
      },
    )
    obj(NETWORKING, "ServiceEntry", "stripe-api", "payments", {
      hosts: ["api.stripe.com"],
      location: "MESH_EXTERNAL",
      resolution: "DNS",
      ports: [{ number: 443, name: "tls", protocol: "TLS" }],
      exportTo: ["."],
    })
    obj(NETWORKING, "DestinationRule", "stripe-api", "payments", { host: "api.stripe.com", trafficPolicy: { tls: { mode: "SIMPLE", sni: "api.stripe.com" }, connectionPool: { tcp: { connectTimeout: "3s" } } }, exportTo: ["."] })
    obj(NETWORKING, "Sidecar", "default", "payments", {
      egress: [{ hosts: ["./*", `${ISTIO_NS}/*`] }],
      outboundTrafficPolicy: { mode: "REGISTRY_ONLY" },
    })
    obj(SECURITY, "AuthorizationPolicy", "payments-api", "payments", {
      selector: { matchLabels: { app: "payments-api" } },
      action: "ALLOW",
      rules: [
        {
          from: [{ source: { principals: ["cluster.local/ns/storefront/sa/default"], requestPrincipals: ["https://auth.acme.io/*"] } }],
          to: [{ operation: { methods: ["POST"], paths: ["/v1/charges", "/v1/refunds"] } }],
        },
        { from: [{ source: { namespaces: ["monitoring"] } }], to: [{ operation: { methods: ["GET"], paths: ["/metrics"] } }] },
      ],
    })
    obj(SECURITY, "AuthorizationPolicy", "deny-debug", "payments", {
      action: "DENY",
      rules: [{ to: [{ operation: { paths: ["/debug/*", "/admin/*"] } }] }],
    })
    obj(SECURITY, "RequestAuthentication", "payments-api", "payments", {
      selector: { matchLabels: { app: "payments-api" } },
      jwtRules: [{ issuer: "https://auth.acme.io", jwksUri: "https://auth.acme.io/.well-known/jwks.json", audiences: ["payments"] }],
    })
  }

  if (has("search")) {
    // The search cluster older services still call, on VMs outside the mesh.
    obj(NETWORKING, "ServiceEntry", "legacy-search", "search", {
      hosts: ["search-legacy.acme.internal"],
      location: "MESH_INTERNAL",
      resolution: "STATIC",
      ports: [{ number: 9200, name: "http", protocol: "HTTP" }],
      endpoints: [
        { address: "10.20.0.15", labels: { zone: "europe-west1-b" } },
        { address: "10.20.0.16", labels: { zone: "europe-west1-c" } },
      ],
    })
    obj(SECURITY, "AuthorizationPolicy", "elasticsearch", "search", {
      selector: { matchLabels: { app: "elasticsearch" } },
      action: "ALLOW",
      rules: [{ from: [{ source: { principals: ["cluster.local/ns/search/sa/default"] } }], to: [{ operation: { ports: ["9200"] } }] }],
    })
  }
  return out
}
