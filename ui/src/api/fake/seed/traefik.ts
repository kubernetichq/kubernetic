// Traefik on the clusters that run it (staging), beside ingress-nginx: the
// storefront behind an IngressRoute, its API through a rate limit and its web
// split by weight with the next release, whose Service isn't deployed yet, so
// the UI has something to show. Elasticsearch is reached by SNI over TCP,
// DNS over UDP, and the TLS defaults and backend transports are Traefik's own.

import type { K8sObject } from "../../types"
import { meta, type BuildCtx } from "../objects"
import { DAY, rng } from "../rand"
import type { ClusterSeed } from "./fleet"

export const TRAEFIK_NS = "traefik"
const API = "traefik.io/v1alpha1"

export function traefikObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!c.namespaces.some((n) => n.name === TRAEFIK_NS)) return []
  // Its own random stream, so adding it doesn't change what the other seeds generate.
  const t: BuildCtx = { ...ctx, r: rng(`traefik:${c.name}`) }
  const age = Math.max(2, c.ageDays - 20) * DAY
  const out: K8sObject[] = []
  const obj = (kind: string, name: string, namespace: string, spec: object): K8sObject => {
    const o: K8sObject = { apiVersion: API, kind, metadata: meta(t, name, namespace, t.r.int(3, 40) * DAY), spec }
    out.push(o)
    return o
  }
  const service = (namespace: string, name: string) => objs.find((o) => o.kind === "Service" && o.apiVersion === "v1" && o.metadata.namespace === namespace && o.metadata.name === name)
  const port = (svc: K8sObject | undefined) => svc?.spec.ports?.[0]?.port ?? 80

  out.push(
    { apiVersion: API, kind: "TLSOption", metadata: meta(t, "default", TRAEFIK_NS, age), spec: { minVersion: "VersionTLS12", sniStrict: true, cipherSuites: ["TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256", "TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384"], curvePreferences: ["X25519", "CurveP256"] } },
    { apiVersion: API, kind: "TLSStore", metadata: meta(t, "default", TRAEFIK_NS, age), spec: { defaultCertificate: { secretName: `wildcard-${c.name}-tls` } } },
  )
  obj("Middleware", "redirect-https", TRAEFIK_NS, { redirectScheme: { scheme: "https", permanent: true } })

  const ingress = objs.find((o) => o.kind === "Ingress" && o.metadata.namespace === "storefront")
  const web = service("storefront", "storefront-web")
  const api = service("storefront", "storefront-api")
  if (ingress && web && api) {
    const host = ingress.spec.rules[0].host as string
    obj("Middleware", "strip-api", "storefront", { stripPrefix: { prefixes: ["/api"] } })
    obj("Middleware", "rate-limit", "storefront", { rateLimit: { average: 100, burst: 50, period: "1s" } })
    obj("Middleware", "security-headers", "storefront", { headers: { stsSeconds: 31536000, stsIncludeSubdomains: true, frameDeny: true, contentTypeNosniff: true } })
    obj("Middleware", "api", "storefront", { chain: { middlewares: [{ name: "rate-limit" }, { name: "strip-api" }] } })
    // The next release takes a twentieth of the traffic once it's deployed.
    obj("TraefikService", "storefront-web-split", "storefront", {
      weighted: {
        services: [
          { name: web.metadata.name, port: port(web), weight: 95 },
          { name: "storefront-web-next", port: port(web), weight: 5 },
        ],
        sticky: { cookie: { name: "storefront_release", httpOnly: true, secure: true } },
      },
    })
    obj("IngressRoute", "storefront", "storefront", {
      entryPoints: ["websecure"],
      routes: [
        { match: `Host(\`${host}\`) && PathPrefix(\`/api\`)`, kind: "Rule", priority: 20, middlewares: [{ name: "api" }], services: [{ name: api.metadata.name, port: port(api) }] },
        { match: `Host(\`${host}\`)`, kind: "Rule", middlewares: [{ name: "security-headers" }], services: [{ name: "storefront-web-split", kind: "TraefikService" }] },
      ],
      tls: { certResolver: "letsencrypt", options: { name: "default", namespace: TRAEFIK_NS } },
    })
  }

  const es = service("search", "elasticsearch")
  if (es) {
    obj("MiddlewareTCP", "office-only", "search", { ipAllowList: { sourceRange: ["10.0.0.0/8", "192.168.0.0/16"] } })
    obj("ServersTransportTCP", "elasticsearch", "search", { dialTimeout: "30s", dialKeepAlive: "15s", tls: { serverName: `elasticsearch.search.svc`, rootCAs: [{ secret: "elasticsearch-ca" }] } })
    obj("IngressRouteTCP", "elasticsearch", "search", {
      entryPoints: ["elastic"],
      routes: [{ match: `HostSNI(\`es.${c.name}.acme.io\`)`, middlewares: [{ name: "office-only" }], services: [{ name: es.metadata.name, port: port(es), serversTransport: "elasticsearch" }] }],
      tls: { passthrough: true },
    })
  }

  const dns = objs.find((o) => o.kind === "Service" && o.apiVersion === "v1" && o.metadata.namespace === "kube-system" && o.spec.ports?.some((p: { port: number }) => p.port === 53))
  if (dns) obj("IngressRouteUDP", "dns", "kube-system", { entryPoints: ["dns"], routes: [{ services: [{ name: dns.metadata.name, port: 53 }] }] })

  const payments = service("payments", "payments-api")
  if (payments) obj("ServersTransport", "payments-mtls", "payments", { serverName: "payments-api.payments.svc", rootCAs: [{ secret: "payments-ca" }], certificatesSecrets: ["traefik-client-cert"], forwardingTimeouts: { dialTimeout: "5s", responseHeaderTimeout: "15s" } })

  return out
}
