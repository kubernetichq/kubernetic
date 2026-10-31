// External Secrets Operator on every cluster that runs it: a `platform-secrets`
// ClusterSecretStore backed by the cloud's secret manager (Google Secret
// Manager through Workload Identity on GKE, AWS Secrets Manager through IRSA on
// EKS), ExternalSecrets for the platform's own credentials (Flux's Slack
// webhook, Grafana, the IDP's OIDC client, Argo CD's GitHub App) and each
// team's, and a ClusterExternalSecret that puts a GHCR pull secret in every
// team namespace. The payments team keeps its secrets in Vault behind its own
// SecretStore: its Stripe keys and its Postgres role passwords (the Secrets
// CloudNativePG reads) come from there, and on production it pushes the app
// database's URI back for the warehouse sync. A few things are off so the UI
// has something to show: on staging, Vault refuses the payments store's
// Kubernetes login (the cluster's service account issuer changed and the auth
// mount wasn't updated), so everything synced through it has gone stale; and
// on prod-us the storefront asks for a secret that only exists in GCP.

import type { K8sObject } from "../../types"
import { makeEvent, meta, ownerRef, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN } from "../rand"
import { shortName, type ClusterSeed } from "./fleet"

const NS = "external-secrets"
const API = "external-secrets.io/v1"
const PUSH_API = "external-secrets.io/v1alpha1"
const STORE = "platform-secrets"
const VAULT = "payments-vault"
const MASK = btoa("********")

type StoreRef = { kind: "ClusterSecretStore" | "SecretStore"; name: string }
const platform: StoreRef = { kind: "ClusterSecretStore", name: STORE }
const vault: StoreRef = { kind: "SecretStore", name: VAULT }

interface DataSeed {
  secretKey: string
  key: string
  property?: string
}

interface EsSeed {
  name: string
  namespace: string
  store: StoreRef
  data: DataSeed[]
  refresh?: string
  /** `target.template`: the Secret's type, labels, and data rendered from the fetched values. */
  template?: { type?: string; labels?: Record<string, string>; data?: Record<string, string> }
  labels?: Record<string, string>
  owner?: K8sObject
  /** Adopt this existing Secret instead of creating one. */
  secret?: K8sObject
  /** The last sync failed: what the controller reports. The Secret keeps what it synced before. */
  failure?: { error: string; since: number; missingKey?: boolean }
}

export function esoObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!c.namespaces.some((n) => n.name === NS)) return []
  const r = ctx.r
  const out: K8sObject[] = []
  const short = shortName(c.name)
  const age = Math.max(2, c.ageDays - 2) * DAY
  const has = (ns: string) => c.namespaces.some((n) => n.name === ns)
  const hash = (n: number) => Array.from({ length: n }, () => "0123456789abcdef"[r.int(0, 15)]).join("")
  const ready = (ok: boolean, reason: string, message: string, at: string) => ({ type: "Ready", status: ok ? "True" : "False", reason, message, lastTransitionTime: at })

  // ---------------------------------------------------------------- stores

  const eks = c.spec.provider === "eks"
  const project = `acme-${{ management: "mgmt", production: "prod", staging: "staging", development: "dev" }[c.spec.environment] ?? short}`
  out.push({
    apiVersion: API,
    kind: "ClusterSecretStore",
    // The fake's bookkeeping: keys this backend doesn't have, so syncing them keeps failing.
    metadata: meta(ctx, STORE, undefined, age, eks ? { annotations: { "fake.kubernetic.com/missing-keys": "search-api-key-storefront" } } : {}),
    spec: {
      provider: eks
        ? { aws: { service: "SecretsManager", region: c.spec.region, auth: { jwt: { serviceAccountRef: { name: "external-secrets", namespace: NS } } } } }
        : {
            gcpsm: {
              projectID: project,
              auth: { workloadIdentity: { clusterLocation: c.spec.region, clusterName: c.name, clusterProjectID: project, serviceAccountRef: { name: "external-secrets", namespace: NS } } },
            },
          },
      refreshInterval: 0,
    },
    status: { capabilities: "ReadWrite", conditions: [ready(true, "Valid", "store validated", ago(age))] },
  })

  const vaultBroken = c.name === "staging-eu-west-1"
  const vaultSince = 6 * HOUR + 40 * MIN
  const vaultLogin = `unable to log in with Kubernetes auth: Error making API request.\n\nURL: PUT https://vault.acme.io/v1/auth/kubernetes-${short}/login\nCode: 403. Errors:\n\n* permission denied`
  if (has("payments")) {
    const sa: K8sObject = { apiVersion: "v1", kind: "ServiceAccount", metadata: meta(ctx, "vault-auth", "payments", age - DAY, { labels: { team: "team-payments" } }) }
    const store: K8sObject = {
      apiVersion: API,
      kind: "SecretStore",
      metadata: meta(ctx, VAULT, "payments", age - DAY, { labels: { team: "team-payments" } }),
      spec: {
        provider: {
          vault: {
            server: "https://vault.acme.io",
            path: "payments",
            version: "v2",
            auth: { kubernetes: { mountPath: `kubernetes-${short}`, role: "payments-eso", serviceAccountRef: { name: "vault-auth" } } },
          },
        },
      },
      status: {
        capabilities: "ReadWrite",
        conditions: [vaultBroken ? ready(false, "InvalidProviderConfig", "unable to validate store", ago(vaultSince)) : ready(true, "Valid", "store validated", ago(age - DAY))],
      },
    }
    out.push(sa, store)
    if (vaultBroken) out.push(makeEvent(ctx, store, "Warning", "InvalidProviderConfig", vaultLogin, { count: 81, ageMs: 4 * MIN, firstAgeMs: vaultSince, source: "secret-store" }))
  }

  // ---------------------------------------------------------------- external secrets

  const seeds: EsSeed[] = []
  const vaultFailure = vaultBroken ? { error: `SecretStore "${VAULT}" is not ready`, since: vaultSince } : undefined

  if (has("flux-system")) {
    seeds.push({ name: "slack-webhook", namespace: "flux-system", store: platform, data: [{ secretKey: "address", key: "flux-slack-webhook" }] })
    if (c.spec.environment === "management") seeds.push({ name: "webhook-token", namespace: "flux-system", store: platform, data: [{ secretKey: "token", key: "flux-github-receiver-token" }] })
  }
  if (has("kubernetic-system")) {
    seeds.push({
      name: "kubernetic-portal-oidc",
      namespace: "kubernetic-system",
      store: platform,
      labels: { app: "kubernetic-portal" },
      data: [
        { secretKey: "client-secret", key: "idp-oidc-client-secret" },
        { secretKey: "session-key", key: "idp-session-encryption-key" },
      ],
    })
  }
  if (has("argocd")) {
    seeds.push({
      name: "github-repo-creds",
      namespace: "argocd",
      store: platform,
      refresh: "24h",
      template: {
        labels: { "argocd.argoproj.io/secret-type": "repo-creds" },
        data: { url: "https://github.com/acme", githubAppID: "{{ .app_id }}", githubAppInstallationID: "{{ .installation_id }}", githubAppPrivateKey: "{{ .private_key }}" },
      },
      data: ["app_id", "installation_id", "private_key"].map((p) => ({ secretKey: p, key: "argocd-github-app", property: p })),
    })
  }
  if (has("monitoring")) {
    seeds.push({
      name: "grafana-admin",
      namespace: "monitoring",
      store: platform,
      labels: { app: "grafana" },
      data: [
        { secretKey: "admin-user", key: "grafana-admin", property: "username" },
        { secretKey: "admin-password", key: "grafana-admin", property: "password" },
      ],
    })
    if (c.spec.environment === "production") seeds.push({ name: "alertmanager-pagerduty", namespace: "monitoring", store: platform, labels: { app: "alertmanager" }, data: [{ secretKey: "routing-key", key: "pagerduty-platform-routing-key" }] })
    seeds.push({ name: "alertmanager-slack", namespace: "monitoring", store: platform, labels: { app: "alertmanager" }, data: [{ secretKey: "webhook-url", key: `slack-webhook-alerts-${short}` }] })
    // Teams' receivers read these (see `monitoring.ts`). The search team's was never added.
    if (has("storefront")) seeds.push({ name: "storefront-alerting", namespace: "storefront", store: platform, labels: { team: "team-storefront" }, data: [{ secretKey: "webhook-url", key: "slack-webhook-storefront-alerts" }] })
  }
  if (has("storefront")) {
    const missing = c.name === "prod-us-east-1"
    seeds.push({
      name: "storefront-api",
      namespace: "storefront",
      store: platform,
      labels: { app: "storefront-api", team: "team-storefront" },
      data: [
        { secretKey: "SESSION_SECRET", key: "storefront-session-secret" },
        { secretKey: "STRIPE_PUBLISHABLE_KEY", key: "storefront-stripe", property: "publishable_key" },
        { secretKey: "SEARCH_API_KEY", key: "search-api-key-storefront" },
      ],
      ...(missing ? { failure: { error: "error processing spec.data[2] (key: search-api-key-storefront), err: Secret does not exist", since: 2 * DAY + 4 * HOUR, missingKey: true } } : {}),
    })
  }
  if (has("search")) {
    seeds.push({
      name: "elasticsearch-credentials",
      namespace: "search",
      store: platform,
      labels: { app: "elasticsearch", team: "team-search" },
      template: { type: "kubernetes.io/basic-auth", data: { username: "elastic", password: "{{ .password }}" } },
      data: [{ secretKey: "password", key: `search-${short}-elastic-password` }],
    })
  }
  if (has("payments")) {
    seeds.push({
      name: "payments-api-stripe",
      namespace: "payments",
      store: vault,
      refresh: "15m",
      labels: { app: "payments-api", team: "team-payments" },
      data: [
        { secretKey: "STRIPE_API_KEY", key: "stripe", property: "api_key" },
        { secretKey: "STRIPE_WEBHOOK_SECRET", key: "stripe", property: "webhook_secret" },
      ],
      failure: vaultFailure,
    })
    if (has("monitoring")) {
      seeds.push({
        name: "payments-alerting",
        namespace: "payments",
        store: vault,
        labels: { team: "team-payments" },
        data: [
          { secretKey: "pagerduty-routing-key", key: "alerting", property: "pagerduty_routing_key" },
          { secretKey: "slack-webhook-url", key: "alerting", property: "slack_webhook_url" },
        ],
        failure: vaultFailure,
      })
    }
  }
  // CloudNativePG reads each managed role's password from a Secret: those come from the team's store.
  for (const s of objs.filter((o) => o.kind === "Secret" && o.metadata.labels?.["cnpg.io/reload"] === "true" && !o.metadata.ownerReferences?.length)) {
    const ns = s.metadata.namespace!
    const payments = ns === "payments"
    seeds.push({
      name: s.metadata.name,
      namespace: ns,
      store: payments ? vault : platform,
      secret: s,
      labels: payments ? { team: "team-payments" } : undefined,
      template: { type: "kubernetes.io/basic-auth", labels: { "cnpg.io/reload": "true" }, data: { username: atob(s.data!.username), password: "{{ .password }}" } },
      data: [payments ? { secretKey: "password", key: `postgres/${s.metadata.name}`, property: "password" } : { secretKey: "password", key: `${short}-${s.metadata.name}` }],
      failure: payments ? vaultFailure : undefined,
    })
  }

  // A pull secret for GHCR in every team namespace, from one ClusterExternalSecret.
  const teams = ["team-storefront", "team-payments", "team-search"]
  const pullNamespaces = c.namespaces.filter((n) => n.team && teams.includes(n.team)).map((n) => n.name)
  const pullSpec = {
    refreshInterval: "12h",
    secretStoreRef: platform,
    target: {
      name: "ghcr-pull",
      creationPolicy: "Owner",
      template: { type: "kubernetes.io/dockerconfigjson", data: { ".dockerconfigjson": '{"auths":{"ghcr.io":{"auth":"{{ printf "acme-bot:%s" .token | b64enc }}"}}}' } },
    },
    data: [{ secretKey: "token", remoteRef: { key: "ghcr-pull-token" } }],
  }
  const ces: K8sObject = {
    apiVersion: API,
    kind: "ClusterExternalSecret",
    metadata: meta(ctx, "ghcr-pull", undefined, age),
    spec: {
      externalSecretName: "ghcr-pull",
      namespaceSelectors: [{ matchExpressions: [{ key: "team", operator: "In", values: teams }] }],
      refreshTime: "1m",
      externalSecretSpec: pullSpec,
    },
    status: { externalSecretName: "ghcr-pull", provisionedNamespaces: pullNamespaces, conditions: [{ type: "Ready", status: "True", lastTransitionTime: ago(age) }] },
  }
  out.push(ces)
  for (const ns of pullNamespaces) {
    seeds.push({ name: "ghcr-pull", namespace: ns, store: platform, owner: ces, refresh: "12h", template: pullSpec.target.template, data: [{ secretKey: "token", key: "ghcr-pull-token" }] })
  }

  for (const s of seeds) out.push(...sync(s))

  // ---------------------------------------------------------------- push secrets

  // Production pushes the payments database URI to Vault, where the warehouse sync reads it.
  const appSecret = objs.find((o) => o.kind === "Secret" && o.metadata.namespace === "payments" && o.metadata.name === "payments-db-app")
  if (appSecret && c.spec.environment === "production") {
    const at = ago(r.int(5, 55) * MIN)
    out.push({
      apiVersion: PUSH_API,
      kind: "PushSecret",
      metadata: meta(ctx, "payments-db-warehouse", "payments", age - 3 * DAY, { labels: { team: "team-payments" } }),
      spec: {
        refreshInterval: "1h",
        updatePolicy: "Replace",
        deletionPolicy: "Delete",
        secretStoreRefs: [vault],
        selector: { secret: { name: "payments-db-app" } },
        data: [{ match: { secretKey: "uri", remoteRef: { remoteKey: "warehouse/payments-db", property: "uri" } } }],
      },
      status: {
        refreshTime: at,
        syncedResourceVersion: `1-${hash(32)}`,
        syncedPushSecrets: { [`SecretStore/${VAULT}`]: { "warehouse/payments-db": { match: { secretKey: "uri", remoteRef: { remoteKey: "warehouse/payments-db", property: "uri" } } } } },
        conditions: [ready(true, "Synced", "PushSecret synced successfully", at)],
      },
    })
  }
  return out

  // ---------------------------------------------------------------- one ExternalSecret and its Secret

  function sync(s: EsSeed): K8sObject[] {
    const refresh = s.refresh ?? "1h"
    const esAge = s.owner ? age - DAY : s.secret ? Date.now() - new Date(s.secret.metadata.creationTimestamp!).getTime() + MIN : r.int(20, Math.max(21, c.ageDays - 5)) * DAY
    const intervalMs = { "15m": 15 * MIN, "1h": HOUR, "12h": 12 * HOUR, "24h": DAY }[refresh] ?? HOUR
    const f = s.failure
    const refreshed = f ? f.since + r.int(1, Math.floor(intervalMs / MIN)) * MIN : r.int(1, Math.floor(intervalMs / MIN) - 1) * MIN
    // A new key that never synced isn't in the Secret.
    const synced = f?.missingKey ? s.data.slice(0, -1) : s.data

    const es: K8sObject = {
      apiVersion: API,
      kind: "ExternalSecret",
      metadata: meta(ctx, s.name, s.namespace, esAge, {
        ...(s.labels ? { labels: s.labels } : {}),
        ...(s.owner ? { ownerReferences: [ownerRef(s.owner)] } : {}),
      }),
      spec: {
        refreshInterval: refresh,
        secretStoreRef: s.store,
        target: { name: s.name, creationPolicy: "Owner", deletionPolicy: "Retain", ...(s.template ? { template: { engineVersion: "v2", ...s.template } } : {}) },
        data: s.data.map((d) => ({ secretKey: d.secretKey, remoteRef: { key: d.key, ...(d.property ? { property: d.property } : {}) } })),
      },
      status: {
        refreshTime: ago(refreshed),
        syncedResourceVersion: `1-${hash(32)}`,
        binding: { name: s.name },
        conditions: [
          f
            ? ready(false, "SecretSyncedError", "could not get secret data from provider", ago(f.since))
            : ready(true, "SecretSynced", "secret synced", ago(Math.min(esAge, r.int(1, 30) * DAY))),
        ],
      },
    }
    const managed = {
      labels: { "reconcile.external-secrets.io/created-by": hash(56), "reconcile.external-secrets.io/managed": "true", ...s.template?.labels },
      annotations: { "reconcile.external-secrets.io/data-hash": hash(32) },
    }
    const keys = s.template?.data ? Object.keys(s.template.data) : synced.map((d) => d.secretKey)
    const data = Object.fromEntries(keys.map((k) => [k, MASK]))
    const out: K8sObject[] = [es]
    if (s.secret) {
      // Adopt the Secret the seed already made: ESO owns it now.
      Object.assign(s.secret.metadata, {
        labels: { ...s.secret.metadata.labels, ...managed.labels },
        annotations: { ...s.secret.metadata.annotations, ...managed.annotations },
        ownerReferences: [ownerRef(es)],
      })
    } else {
      out.push({
        apiVersion: "v1",
        kind: "Secret",
        type: s.template?.type ?? "Opaque",
        metadata: meta(ctx, s.name, s.namespace, esAge - 5000, { ...managed, ownerReferences: [ownerRef(es)] }),
        data,
      })
    }
    if (f) {
      out.push(makeEvent(ctx, es, "Warning", "UpdateFailed", f.error, { count: Math.max(2, Math.floor(f.since / (5 * MIN))), ageMs: r.int(1, 4) * MIN, firstAgeMs: f.since, source: "external-secrets" }))
    }
    return out
  }
}
