// cert-manager on every cluster that runs it: Let's Encrypt and self-signed
// ClusterIssuers, a Certificate for every Ingress that asks for one (created by
// ingress-shim and owned by the Ingress), and each Certificate's latest
// issuance: its CertificateRequest and, from an ACME issuer, the Order behind
// it. Challenges only exist while an Order is in flight. The payments team runs
// its own CA Issuer for internal mTLS. A few things are off so the UI has
// something to show: prod-us can't renew us.shop.acme.io (Let's Encrypt can't
// look up its CAA record), staging's renewal is stuck on an HTTP-01 challenge
// the ingress answers with a 404, and staging's payments CA points at a
// ClusterIssuer that doesn't exist, so nothing under it gets issued.

import type { K8sObject } from "../../types"
import { meta, ownerRef, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN } from "../rand"
import type { ClusterSeed } from "./fleet"

const NS = "cert-manager"
const API = "cert-manager.io/v1"
const ACME_API = "acme.cert-manager.io/v1"
const REQUESTER = "system:serviceaccount:cert-manager:cert-manager"
const CSR = "LS0tLS1CRUdJTiBDRVJUSUZJQ0FURSBSRVFVRVNULS0tLS0KTUlJQ3pqQ0NBYllDQVFBd0FEQ0NBU0l3RFFZSktvWklodmNOQVFFQkJRQURnZ0VQQURDQ0FRb0NnZ0VCQUxX…"
const PEM = "LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0tCk1JSUZIekNDQkFlZ0F3SUJBZ0lTQTJ4bTdYYzJ3Y3pLcjBxb0Z2WEdtS0h5TUEwR0NTcUdTSWIzRFFFQkN3VUFNREl4…"

const LETSENCRYPT: Record<string, string> = {
  "letsencrypt-prod": "https://acme-v02.api.letsencrypt.org/directory",
  "letsencrypt-staging": "https://acme-staging-v02.api.letsencrypt.org/directory",
}

type Condition = { type: string; status: "True" | "False"; reason: string; message: string; lastTransitionTime: string; observedGeneration?: number }
const cond = (type: string, ok: boolean, reason: string, message: string, at: string): Condition => ({ type, status: ok ? "True" : "False", reason, message, lastTransitionTime: at, observedGeneration: 1 })
const approved = (at: string) => cond("Approved", true, "cert-manager.io", "Certificate request has been approved by cert-manager.io", at)

interface IssuerRef {
  kind: "ClusterIssuer" | "Issuer"
  name: string
}

/** How a Certificate's latest issuance went. */
type Outcome =
  | { state: "issued" }
  /** The ACME order failed; the certificate in the Secret is still the previous one. */
  | { state: "failed"; message: string; attempts: number; since: number }
  /** A renewal whose HTTP-01 challenge never validates. */
  | { state: "challenge"; reason: string; since: number }
  /** The issuer isn't there or isn't ready, so the request waits and nothing is issued. */
  | { state: "waiting"; message: string; since: number }

interface CertSeed {
  name: string
  namespace: string
  issuer: IssuerRef
  dnsNames?: string[]
  commonName?: string
  isCA?: boolean
  usages?: string[]
  /** Hours, as cert-manager writes durations. */
  durationH?: number
  renewBeforeH?: number
  ageMs: number
  owner?: K8sObject
  labels?: Record<string, string>
  outcome: Outcome
}

export function certManagerObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!c.namespaces.some((n) => n.name === NS)) return []
  const r = ctx.r
  const out: K8sObject[] = []
  const age = Math.max(2, c.ageDays - 1) * DAY
  const account = r.int(1_000_000_000, 2_400_000_000)
  const digits = (min: number, max: number) => String(r.int(min, max))

  // ---------------------------------------------------------------- issuers

  for (const [name, server] of Object.entries(LETSENCRYPT)) {
    const staging = name.endsWith("staging")
    out.push({
      apiVersion: API,
      kind: "ClusterIssuer",
      metadata: meta(ctx, name, undefined, age - DAY),
      spec: {
        acme: {
          server,
          email: "platform@acme.io",
          privateKeySecretRef: { name },
          solvers: [{ http01: { ingress: { ingressClassName: "nginx" } } }],
        },
      },
      status: {
        acme: { uri: `https://acme${staging ? "-staging" : ""}-v02.api.letsencrypt.org/acme/acct/${account + (staging ? 7 : 0)}`, lastRegisteredEmail: "platform@acme.io", lastPrivateKeyHash: `${r.hash(22)}=` },
        conditions: [cond("Ready", true, "ACMEAccountRegistered", "The ACME account was registered with the ACME server", ago(age - DAY))],
      },
    })
    out.push({
      apiVersion: "v1",
      kind: "Secret",
      type: "Opaque",
      metadata: meta(ctx, name, NS, age - DAY),
      data: { "tls.key": "LS0tLS1CRUdJTiBSU0EgUFJJVkFURSBLRVktLS0tLQo…" },
    })
  }
  out.push({
    apiVersion: API,
    kind: "ClusterIssuer",
    metadata: meta(ctx, "selfsigned", undefined, age - DAY),
    spec: { selfSigned: {} },
    status: { conditions: [cond("Ready", true, "IsReady", "", ago(age - DAY))] },
  })

  // ---------------------------------------------------------------- certificates

  const certs: CertSeed[] = []

  // ingress-shim: a Certificate for each TLS block of an annotated Ingress, named after its Secret.
  for (const ing of objs.filter((o) => o.kind === "Ingress")) {
    const issuerName = ing.metadata.annotations?.["cert-manager.io/cluster-issuer"]
    if (!issuerName) continue
    for (const tls of ing.spec.tls ?? []) {
      const host: string = tls.hosts[0]
      const ageMs = Date.now() - new Date(ing.metadata.creationTimestamp!).getTime()
      certs.push({
        name: tls.secretName,
        namespace: ing.metadata.namespace!,
        issuer: { kind: "ClusterIssuer", name: issuerName },
        dnsNames: tls.hosts,
        ageMs,
        owner: ing,
        labels: ing.metadata.labels,
        outcome:
          c.name === "prod-us-east-1" && host === "us.shop.acme.io"
            ? {
                state: "failed",
                message: `ACME challenge failed: DNS problem: SERVFAIL looking up CAA for ${host} - the domain's nameservers may be malfunctioning`,
                attempts: 7,
                since: 26 * DAY,
              }
            : c.name === "staging-eu-west-1" && host === "staging.shop.acme.io"
              ? {
                  state: "challenge",
                  reason: `Waiting for HTTP-01 challenge propagation: wrong status code '404', expected '200'`,
                  since: 3 * HOUR + 20 * MIN,
                }
              : { state: "issued" },
      })
    }
  }

  // The payments team's internal CA: a self-signed root, an Issuer on top, and the ledger's mTLS certificate.
  if (c.namespaces.some((n) => n.name === "payments")) {
    const broken = c.name === "staging-eu-west-1"
    const since = 2 * DAY + 5 * HOUR
    const caIssuer: IssuerRef = { kind: "ClusterIssuer", name: broken ? "self-signed" : "selfsigned" }
    certs.push({
      name: "payments-ca",
      namespace: "payments",
      issuer: caIssuer,
      commonName: "Acme Payments Internal CA",
      isCA: true,
      durationH: 87600,
      ageMs: broken ? since : age - 3 * DAY,
      labels: { team: "team-payments" },
      outcome: broken ? { state: "waiting", message: `Referenced "ClusterIssuer" not found: clusterissuer.cert-manager.io "self-signed" not found`, since } : { state: "issued" },
    })
    out.push({
      apiVersion: API,
      kind: "Issuer",
      metadata: meta(ctx, "payments-ca", "payments", broken ? since : age - 3 * DAY, { labels: { team: "team-payments" } }),
      spec: { ca: { secretName: "payments-ca" } },
      status: {
        conditions: [
          broken
            ? cond("Ready", false, "ErrGetKeyPair", `Error getting keypair for CA issuer: secrets "payments-ca" not found`, ago(since))
            : cond("Ready", true, "KeyPairVerified", "Signing CA verified", ago(age - 3 * DAY)),
        ],
      },
    })
    certs.push({
      name: "ledger-mtls",
      namespace: "payments",
      issuer: { kind: "Issuer", name: "payments-ca" },
      commonName: "ledger.payments.svc",
      dnsNames: ["ledger.payments.svc", "ledger.payments.svc.cluster.local"],
      usages: ["server auth", "client auth"],
      durationH: 2160,
      renewBeforeH: 360,
      ageMs: broken ? since : age - 3 * DAY,
      labels: { app: "ledger", team: "team-payments" },
      outcome: broken ? { state: "waiting", message: "Referenced issuer does not have a Ready status condition", since } : { state: "issued" },
    })
  }

  for (const s of certs) out.push(...issue(s))
  return out

  // ---------------------------------------------------------------- one certificate's issuance

  function issue(s: CertSeed): K8sObject[] {
    const o = s.outcome
    const acme = s.issuer.kind === "ClusterIssuer" && s.issuer.name in LETSENCRYPT
    const durationH = s.durationH ?? 2160
    const lifetime = durationH * HOUR
    const renewBefore = (s.renewBeforeH ?? durationH / 3) * HOUR
    const issued = o.state !== "waiting"
    // When the certificate in the Secret was issued: renewals run every (lifetime - renewBefore).
    const cycle = lifetime - renewBefore
    const issuedAgo = o.state === "failed" || o.state === "challenge" ? cycle + o.since : r.int(Math.min(s.ageMs, 2 * DAY), Math.min(s.ageMs, cycle - DAY))
    const renewals = Math.floor(Math.max(0, s.ageMs - issuedAgo) / cycle)
    const revision = issued ? renewals + 1 : undefined
    const notBefore = Date.now() - issuedAgo
    const secret = s.name
    const nextKey = `${s.name}-${r.hash(5)}`
    // ingress-shim creates the Certificate with its Ingress; it can't be younger than what it issued.
    const certAge = Math.max(s.ageMs, issuedAgo + HOUR)

    const cert: K8sObject = {
      apiVersion: API,
      kind: "Certificate",
      metadata: meta(ctx, s.name, s.namespace, certAge, {
        ...(s.labels ? { labels: s.labels } : {}),
        ...(s.owner ? { ownerReferences: [ownerRef(s.owner)] } : {}),
      }),
      spec: {
        secretName: secret,
        issuerRef: { group: "cert-manager.io", ...s.issuer },
        ...(s.commonName ? { commonName: s.commonName } : {}),
        ...(s.dnsNames ? { dnsNames: s.dnsNames } : {}),
        ...(s.isCA ? { isCA: true } : {}),
        ...(s.usages ? { usages: s.usages } : {}),
        ...(s.durationH ? { duration: `${s.durationH}h0m0s` } : {}),
        ...(s.renewBeforeH ? { renewBefore: `${s.renewBeforeH}h0m0s` } : {}),
        privateKey: s.isCA ? { algorithm: "ECDSA", size: 384 } : { algorithm: "ECDSA", size: 256, rotationPolicy: "Always" },
      },
      status: {},
    }
    const certUp = cond("Ready", true, "Ready", "Certificate is up to date and has not expired", ago(issuedAgo))
    switch (o.state) {
      case "issued":
        cert.status = { revision, notBefore: ago(issuedAgo), notAfter: new Date(notBefore + lifetime).toISOString(), renewalTime: new Date(notBefore + cycle).toISOString(), conditions: [certUp] }
        break
      case "failed":
        cert.status = {
          revision,
          notBefore: ago(issuedAgo),
          notAfter: new Date(notBefore + lifetime).toISOString(),
          renewalTime: ago(o.since),
          failedIssuanceAttempts: o.attempts,
          lastFailureTime: ago(5 * HOUR + 12 * MIN),
          conditions: [certUp, cond("Issuing", false, "Failed", `The certificate request has failed to complete and will be retried: ${o.message}`, ago(5 * HOUR + 12 * MIN))],
        }
        break
      case "challenge":
        cert.status = {
          revision,
          notBefore: ago(issuedAgo),
          notAfter: new Date(notBefore + lifetime).toISOString(),
          renewalTime: ago(o.since),
          nextPrivateKeySecretName: nextKey,
          conditions: [certUp, cond("Issuing", true, "Renewing", `Renewing certificate as renewal was scheduled at ${new Date(Date.now() - o.since).toISOString()}`, ago(o.since))],
        }
        break
      case "waiting":
        cert.status = {
          nextPrivateKeySecretName: nextKey,
          conditions: [
            cond("Ready", false, "DoesNotExist", "Issuing certificate as Secret does not exist", ago(o.since)),
            cond("Issuing", true, "DoesNotExist", "Issuing certificate as Secret does not exist", ago(o.since)),
          ],
        }
        break
    }
    const objects: K8sObject[] = [cert]

    // The Secret, once something was issued into it.
    if (issued) {
      objects.push({
        apiVersion: "v1",
        kind: "Secret",
        type: "kubernetes.io/tls",
        metadata: meta(ctx, secret, s.namespace, certAge, {
          labels: { "controller.cert-manager.io/fao": "true" },
          annotations: {
            "cert-manager.io/certificate-name": s.name,
            "cert-manager.io/issuer-kind": s.issuer.kind,
            "cert-manager.io/issuer-name": s.issuer.name,
            "cert-manager.io/issuer-group": "cert-manager.io",
            ...(s.commonName ? { "cert-manager.io/common-name": s.commonName } : {}),
            ...(s.dnsNames ? { "cert-manager.io/alt-names": s.dnsNames.join(",") } : {}),
          },
        }),
        data: { ...(acme ? {} : { "ca.crt": PEM }), "tls.crt": PEM, "tls.key": "LS0tLS1CRUdJTiBFQyBQUklWQVRFIEtFWS0tLS0tCk…" },
      })
    }

    // The latest CertificateRequest, plus the one being retried or waited on.
    const request = (rev: number, createdAgo: number, ready: Condition, extra: Record<string, unknown> = {}): K8sObject => ({
      apiVersion: API,
      kind: "CertificateRequest",
      metadata: meta(ctx, `${s.name}-${rev}`, s.namespace, createdAgo, {
        ...(s.labels ? { labels: s.labels } : {}),
        annotations: {
          "cert-manager.io/certificate-name": s.name,
          "cert-manager.io/certificate-revision": String(rev),
          "cert-manager.io/private-key-secret-name": nextKey,
        },
        ownerReferences: [ownerRef(cert)],
      }),
      spec: {
        request: CSR,
        issuerRef: { group: "cert-manager.io", ...s.issuer },
        duration: `${durationH}h0m0s`,
        ...(s.isCA ? { isCA: true } : {}),
        usages: s.usages ?? ["digital signature", "key encipherment"],
        username: REQUESTER,
        groups: ["system:serviceaccounts", "system:serviceaccounts:cert-manager", "system:authenticated"],
      },
      status: { conditions: [approved(ago(createdAgo)), ready], ...extra },
    })

    const issuedAt = ago(issuedAgo)
    if (revision) {
      const cr = request(revision, issuedAgo + 40 * 1000, cond("Ready", true, "Issued", "Certificate fetched from issuer successfully", issuedAt), {
        certificate: PEM,
        ...(acme ? {} : { ca: PEM }),
      })
      objects.push(cr)
      if (acme) objects.push(order(cr, s.dnsNames ?? [], "valid", issuedAgo + 38 * 1000))
    }
    const next = (revision ?? 0) + 1
    switch (o.state) {
      case "failed": {
        const at = ago(5 * HOUR + 12 * MIN)
        const cr = request(next, 5 * HOUR + 14 * MIN, cond("Ready", false, "Failed", "", at), { failureTime: at })
        const ord = order(cr, s.dnsNames ?? [], "invalid", 5 * HOUR + 14 * MIN, { message: o.message, at })
        cr.status.conditions[1].message = `Failed to wait for order resource "${ord.metadata.name}" to become ready: order is in "invalid" state: ${o.message}`
        objects.push(cr, ord)
        break
      }
      case "challenge": {
        const cr = request(next, o.since, cond("Ready", false, "Pending", "", ago(o.since)))
        const ord = order(cr, s.dnsNames ?? [], "pending", o.since)
        cr.status.conditions[1].message = `Waiting on certificate issuance from order ${s.namespace}/${ord.metadata.name}: "pending"`
        objects.push(cr, ord, challenge(ord, o.reason, o.since))
        break
      }
      case "waiting":
        objects.push(request(1, o.since, cond("Ready", false, "Pending", o.message, ago(o.since))))
        break
    }
    return objects
  }

  function order(cr: K8sObject, dnsNames: string[], state: "valid" | "pending" | "invalid", createdAgo: number, fail?: { message: string; at: string }): K8sObject {
    const issuer = cr.spec.issuerRef.name as string
    const base = `${LETSENCRYPT[issuer].replace("/directory", "")}/acme`
    const id = digits(100_000_000_000, 499_999_999_999)
    return {
      apiVersion: ACME_API,
      kind: "Order",
      metadata: meta(ctx, `${cr.metadata.name}-${digits(100_000_000, 4_294_967_295)}`, cr.metadata.namespace, createdAgo, {
        ...(cr.metadata.labels ? { labels: cr.metadata.labels } : {}),
        ownerReferences: [ownerRef(cr)],
      }),
      spec: { request: CSR, issuerRef: cr.spec.issuerRef, dnsNames, duration: cr.spec.duration },
      status: {
        url: `${base}/order/${account}/${id}`,
        finalizeURL: `${base}/finalize/${account}/${id}`,
        authorizations: dnsNames.map((dns) => ({
          url: `${base}/authz/${account}/${digits(100_000_000_000, 999_999_999_999)}`,
          identifier: dns,
          initialState: "pending",
          wildcard: false,
          challenges: [
            { type: "http-01", url: `${base}/chall/${account}/${digits(100_000_000, 999_999_999)}/${r.hash(6)}`, token: r.hash(43) },
            { type: "dns-01", url: `${base}/chall/${account}/${digits(100_000_000, 999_999_999)}/${r.hash(6)}`, token: r.hash(43) },
          ],
        })),
        state,
        ...(state === "valid" ? { certificate: PEM } : {}),
        ...(fail ? { reason: `Failed to finalize Order: 403 urn:ietf:params:acme:error:unauthorized: ${fail.message}`, failureTime: fail.at } : {}),
      },
    }
  }

  function challenge(ord: K8sObject, reason: string, createdAgo: number): K8sObject {
    const authz = ord.status.authorizations[0]
    const http = authz.challenges.find((ch: { type: string }) => ch.type === "http-01")
    return {
      apiVersion: ACME_API,
      kind: "Challenge",
      metadata: meta(ctx, `${ord.metadata.name}-${digits(100_000_000, 4_294_967_295)}`, ord.metadata.namespace, createdAgo, {
        ...(ord.metadata.labels ? { labels: ord.metadata.labels } : {}),
        finalizers: ["finalizer.acme.cert-manager.io"],
        ownerReferences: [ownerRef(ord)],
      }),
      spec: {
        type: "HTTP-01",
        dnsName: authz.identifier,
        wildcard: false,
        url: http.url,
        authorizationURL: authz.url,
        token: http.token,
        key: `${http.token}.${r.hash(43)}`,
        issuerRef: ord.spec.issuerRef,
        solver: { http01: { ingress: { ingressClassName: "nginx" } } },
      },
      status: { processing: true, presented: true, state: "pending", reason },
    }
  }
}
