// The Secrets Store CSI Driver on the two clusters whose teams mount secrets
// as files: prod-us with AWS' provider, staging with Vault's. The driver and
// its provider run on every node, in kube-system. The payments API's class
// also keeps a Kubernetes Secret, for its environment. One thing is off so
// the UI has something to show: on staging, Vault refuses the refunds
// service's role, so its pod waits for its volume and never starts.

import { parse } from "yaml"
import { parseApiVersion } from "@/lib/k8s"
import type { K8sObject } from "../../types"
import { makeEvent, makePod, makeReplicaSet, makeWorkload, meta, templateHash, workloadStatus, type BuildCtx, type WorkloadSeed } from "../objects"
import { DAY, HOUR, MIN, rng } from "../rand"
import type { ClusterSeed } from "./fleet"

export const SECRETS_STORE_GROUP = "secrets-store.csi.x-k8s.io"
export const SECRETS_STORE_DRIVER = "secrets-store.csi.k8s.io"
const API = `${SECRETS_STORE_GROUP}/v1`
/** The fake's bookkeeping: why mounting this class fails, as its provider says it. */
const MOUNT_ERROR = "fake.kubernetic.com/mount-error"

export const isProviderClass = (o: K8sObject) => o.kind === "SecretProviderClass" && parseApiVersion(o.apiVersion).group === SECRETS_STORE_GROUP

const PROVIDERS: Record<string, "aws" | "vault"> = { "prod-us-east-1": "aws", "staging-eu-west-1": "vault" }
export const hasSecretsStore = (c: ClusterSeed) => c.name in PROVIDERS

/** The classes a pod's volumes name. */
export function classesOf(pod: K8sObject): string[] {
  const volumes = (pod.spec?.volumes ?? []) as { csi?: { driver?: string; volumeAttributes?: Record<string, string> } }[]
  return [...new Set(volumes.flatMap((v) => (v.csi?.driver === SECRETS_STORE_DRIVER ? (v.csi.volumeAttributes?.secretProviderClass ?? []) : [])))]
}

/** What a class' parameters name to fetch, by the file each becomes. */
function objectsOf(cls: K8sObject): string[] {
  const p = cls.spec?.parameters ?? {}
  try {
    const listed: unknown = parse(p.objects ?? p.secrets ?? "")
    // Azure's is an `array` of YAML strings.
    const items = Array.isArray(listed) ? listed : ((listed as { array?: string[] } | null)?.array ?? []).map((x) => parse(x) as unknown)
    return (items as Record<string, string>[]).flatMap((o) => o?.objectAlias ?? o?.objectName ?? o?.path ?? o?.fileName ?? []).sort()
  } catch {
    return []
  }
}

/** Why a pod's secrets can't be mounted, as the kubelet's event says it; nothing where they can. */
export function mountFault(pod: K8sObject, classes: K8sObject[]): string | undefined {
  for (const name of classesOf(pod)) {
    const cls = classes.find((c) => c.metadata.name === name && c.metadata.namespace === pod.metadata.namespace)
    const at = `${pod.metadata.namespace}/${pod.metadata.name}`
    const why = cls
      ? cls.metadata.annotations?.[MOUNT_ERROR] && `failed to mount secrets store objects for pod ${at}, err: rpc error: code = Unknown desc = error making mount request: ${cls.metadata.annotations[MOUNT_ERROR]}`
      : `failed to get secretproviderclass ${pod.metadata.namespace}/${name}, error: SecretProviderClass.${SECRETS_STORE_GROUP} "${name}" not found`
    if (why) return `MountVolume.SetUp failed for volume "secrets" : rpc error: code = Unknown desc = ${why}`
  }
}

/** What the driver writes once a pod's secrets are mounted: a status for each class, which goes with the pod. */
export function podStatuses(ctx: BuildCtx, pod: K8sObject, classes: K8sObject[], ageMs: number): K8sObject[] {
  return classesOf(pod).flatMap((name) => {
    const cls = classes.find((c) => c.metadata.name === name && c.metadata.namespace === pod.metadata.namespace)
    if (!cls) return []
    return [{
      apiVersion: API,
      kind: "SecretProviderClassPodStatus",
      metadata: meta(ctx, `${pod.metadata.name}-${pod.metadata.namespace}-${name}`, pod.metadata.namespace, ageMs, {
        labels: { "internal.secrets-store.csi.k8s.io/node-name": pod.spec.nodeName },
        // The pod owns it, but isn't its controller.
        ownerReferences: [{ apiVersion: "v1", kind: "Pod", name: pod.metadata.name, uid: pod.metadata.uid! }],
      }),
      status: {
        mounted: true,
        podName: pod.metadata.name,
        secretProviderClassName: name,
        targetPath: `/var/lib/kubelet/pods/${pod.metadata.uid}/volumes/kubernetes.io~csi/secrets/mount`,
        // The same for every pod until a value changes in the store.
        objects: objectsOf(cls).map((id) => ({ id, version: rng(`${cls.metadata.uid}/${id}`).hash(43) })),
      },
    }]
  })
}

/** The Secrets a pod's classes keep, owned by what owns the pod (its ReplicaSet). */
export function syncedSecrets(ctx: BuildCtx, pod: K8sObject, classes: K8sObject[], ageMs: number): K8sObject[] {
  return classesOf(pod).flatMap((name) => {
    const cls = classes.find((c) => c.metadata.name === name && c.metadata.namespace === pod.metadata.namespace)
    return ((cls?.spec?.secretObjects ?? []) as { secretName: string; type?: string; labels?: Record<string, string>; data?: { key: string }[] }[]).map((s) => ({
      apiVersion: "v1",
      kind: "Secret",
      type: s.type || "Opaque",
      metadata: meta(ctx, s.secretName, pod.metadata.namespace, ageMs, {
        labels: { ...s.labels, "secrets-store.csi.k8s.io/managed": "true" },
        ownerReferences: (pod.metadata.ownerReferences ?? []).map(({ controller: _c, ...r }) => r),
      }),
      data: Object.fromEntries((s.data ?? []).map((d) => [d.key, btoa("********")])),
    }))
  })
}

const yamlList = (items: Record<string, string>[]) => items.map((o) => Object.entries(o).map(([k, v], i) => `${i ? "  " : "- "}${k}: ${JSON.stringify(v)}`).join("\n")).join("\n") + "\n"

export function secretsStoreObjects(c: ClusterSeed, clusterCtx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  const provider = PROVIDERS[c.name]
  if (!provider) return []
  // Its own random stream, so it doesn't reshuffle what the cluster draws after it.
  const ctx: BuildCtx = { ...clusterCtx, r: rng(`${c.name}/secrets-store`) }
  const r = ctx.r
  const out: K8sObject[] = []
  const age = Math.max(2, c.ageDays - 40) * DAY
  const team = { team: "team-payments" }

  // ---------------------------------------------------------------- the driver

  const daemons: WorkloadSeed[] = [
    { name: "secrets-store-csi-driver", kind: "DaemonSet", image: "registry.k8s.io/csi-secrets-store/driver:v1.6.2", cpu: "50m", memory: "100Mi", component: "driver", labels: { "app.kubernetes.io/instance": "secrets-store-csi-driver" } },
    provider === "aws"
      ? { name: "secrets-store-csi-driver-provider-aws", kind: "DaemonSet", image: "public.ecr.aws/aws-secrets-manager/secrets-store-csi-driver-provider-aws:2.1.1", cpu: "50m", memory: "100Mi", component: "provider" }
      : { name: "vault-csi-provider", kind: "DaemonSet", image: "hashicorp/vault-csi-provider:1.8.0", cpu: "50m", memory: "100Mi", component: "provider" },
  ]
  for (const w of daemons) {
    const ds = makeWorkload(ctx, "kube-system", w, undefined, age)
    const pods = ctx.nodes.map((node) => {
      const pod = makePod(ctx, ds, ds.spec.template, `${w.name}-${r.hash(5)}`, "Running", r.int(2, 20) * DAY)
      pod.spec.nodeName = node
      return pod
    })
    workloadStatus(ds, pods)
    out.push(ds, ...pods)
  }

  // ---------------------------------------------------------------- classes

  const cls = (name: string, parameters: Record<string, string>, more: { secretObjects?: object[]; annotations?: Record<string, string> } = {}): K8sObject => ({
    apiVersion: API,
    kind: "SecretProviderClass",
    metadata: meta(ctx, name, "payments", age - DAY, { labels: team, ...(more.annotations ? { annotations: more.annotations } : {}) }),
    spec: { provider, parameters, ...(more.secretObjects ? { secretObjects: more.secretObjects } : {}) },
  })
  const vault = (role: string, objects: Record<string, string>[]) => ({ vaultAddress: "https://vault.acme.io", roleName: role, objects: yamlList(objects) })
  const signing = [{ secretName: "payments-api-signing", type: "Opaque", labels: { app: "payments-api" }, data: [{ objectName: "webhook-signing-key", key: "WEBHOOK_SIGNING_KEY" }] }]
  const classes =
    provider === "aws"
      ? [
          cls("payments-api", { region: c.spec.region, objects: yamlList([{ objectName: "payments/webhook-signing-key", objectType: "secretsmanager", objectAlias: "webhook-signing-key" }, { objectName: "payments/acquirer-client-cert", objectType: "secretsmanager", objectAlias: "acquirer.pem" }]) }, { secretObjects: signing }),
          cls("payments-worker", { region: c.spec.region, objects: yamlList([{ objectName: "/payments/ledger/hmac-key", objectType: "ssmparameter", objectAlias: "ledger-hmac-key" }]) }),
        ]
      : [
          cls("payments-api", vault("payments-api", [{ objectName: "webhook-signing-key", secretPath: "payments/data/webhooks", secretKey: "signing_key" }, { objectName: "acquirer.pem", secretPath: "payments/data/acquirer", secretKey: "client_cert" }]), { secretObjects: signing }),
          cls("payments-refunds", vault("payments-refunds", [{ objectName: "refunds-api-key", secretPath: "payments/data/refunds", secretKey: "api_key" }]), {
            annotations: { [MOUNT_ERROR]: 'couldn\'t read secret "refunds-api-key": failed to login: Error making API request.\n\nURL: POST https://vault.acme.io/v1/auth/kubernetes/login\nCode: 403. Errors:\n\n* permission denied' },
          }),
        ]
  out.push(...classes)

  // ---------------------------------------------------------------- the refunds service, waiting on staging

  const pods = objs.filter((o) => o.kind === "Pod")
  if (provider === "vault") {
    const waiting = 3 * HOUR + 12 * MIN
    const deploy = makeWorkload(ctx, "payments", { name: "payments-refunds", kind: "Deployment", image: "ghcr.io/acme/payments-refunds:0.4.0", replicas: 1, port: 8080, component: "api", secretClass: "payments-refunds" }, "team-payments", waiting)
    const rs = makeReplicaSet(ctx, deploy, templateHash(deploy.spec.template), 1, waiting)
    deploy.metadata.annotations = { ...deploy.metadata.annotations, "deployment.kubernetes.io/revision": "1" }
    const pod = makePod(ctx, rs, rs.spec.template, `${rs.metadata.name}-${r.hash(5)}`, "ContainerCreating", waiting)
    workloadStatus(rs, [pod])
    workloadStatus(deploy, [pod])
    out.push(deploy, rs, pod, makeEvent(ctx, pod, "Warning", "FailedMount", mountFault(pod, classes)!, { count: 101, ageMs: 70 * 1000, firstAgeMs: waiting }))
  }

  // ---------------------------------------------------------------- mounted

  const secrets = new Set<string>()
  for (const pod of pods) {
    if (!pod.spec.nodeName || !classesOf(pod).length || mountFault(pod, classes)) continue
    const podAge = Date.now() - Date.parse(pod.metadata.creationTimestamp!)
    out.push(...podStatuses(ctx, pod, classes, podAge))
    for (const s of syncedSecrets(ctx, pod, classes, podAge)) {
      if (secrets.has(s.metadata.name)) continue
      secrets.add(s.metadata.name)
      out.push(s)
    }
  }
  return out
}
