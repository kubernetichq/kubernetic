// Trivy Operator on prod-eu-west-1 and staging: what it reports of every
// workload there, as its reports are: one for each container's image
// (vulnerabilities, secrets, an SBOM) and one for how the workload is set up,
// each owned by it (a Deployment's by its current ReplicaSet).
//
// What is found follows from what is scanned: an image finds the same wherever
// it runs, by what it is built on, and the checks read the pod template.

import type { K8sObject } from "../../types"
import { meta, ownerRef, type BuildCtx } from "../objects"
import { DAY, HOUR, rng } from "../rand"
import type { ClusterSeed } from "./fleet"

export const TRIVY_NS = "trivy-system"
const GROUP = "aquasecurity.github.io"
const SCANNER = { name: "Trivy", vendor: "Aqua Security", version: "0.77.0" }

export const hasTrivy = (c: ClusterSeed) => c.namespaces.some((n) => n.name === TRIVY_NS)
export const isTrivyReport = (o: K8sObject) => o.apiVersion.startsWith(`${GROUP}/`)

type Severity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "UNKNOWN"
const SEVERITIES: Severity[] = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "UNKNOWN"]

function summary(found: { severity: Severity }[], { unknown = false } = {}) {
  const n = (s: Severity) => found.filter((f) => f.severity === s).length
  return { criticalCount: n("CRITICAL"), highCount: n("HIGH"), mediumCount: n("MEDIUM"), lowCount: n("LOW"), ...(unknown ? { unknownCount: n("UNKNOWN") } : {}) }
}

// ---------------------------------------------------------------- images

type Vulnerability = [id: string, severity: Severity, score: number, resource: string, installed: string, fixed: string, title: string]

const DEBIAN: Vulnerability[] = [
  ["CVE-2023-45853", "CRITICAL", 9.8, "zlib1g", "1:1.2.13.dfsg-1", "", "zlib: integer overflow and resultant heap-based buffer overflow in zipOpenNewFileInZip4_6"],
  ["CVE-2024-37371", "CRITICAL", 9.1, "libkrb5-3", "1.20.1-2+deb12u1", "1.20.1-2+deb12u2", "krb5: GSS message token handling"],
  ["CVE-2024-6119", "HIGH", 7.5, "libssl3", "3.0.13-1~deb12u1", "3.0.14-1~deb12u2", "openssl: Possible denial of service in X.509 name checks"],
  ["CVE-2024-2511", "MEDIUM", 5.9, "libssl3", "3.0.13-1~deb12u1", "3.0.14-1~deb12u1", "openssl: Unbounded memory growth with session handling in TLSv1.3"],
  ["CVE-2023-4641", "MEDIUM", 5.5, "passwd", "1:4.13+dfsg1-1+b1", "", "shadow-utils: possible password leak during passwd(1) change"],
  ["CVE-2011-3374", "LOW", 3.7, "libapt-pkg6.0", "2.6.1", "", "It was found that apt-key in apt, all versions, do not correctly valid ..."],
  ["CVE-2005-2541", "LOW", 7, "tar", "1.34+dfsg-1.2+deb12u1", "", "tar: does not properly warn the user when extracting setuid or setgid files"],
]
const GO: Vulnerability[] = [
  ["CVE-2024-24790", "CRITICAL", 9.8, "stdlib", "v1.22.2", "1.21.11, 1.22.4", "golang: net/netip: Unexpected behavior from Is methods for IPv4-mapped IPv6 addresses"],
  ["CVE-2024-45337", "CRITICAL", 9.1, "golang.org/x/crypto", "v0.21.0", "0.31.0", "golang.org/x/crypto/ssh: Misuse of ServerConfig.PublicKeyCallback may cause authorization bypass"],
  ["CVE-2023-39325", "HIGH", 7.5, "golang.org/x/net", "v0.15.0", "0.17.0", "golang: net/http, x/net/http2: rapid stream resets can cause excessive work"],
  ["CVE-2023-45288", "MEDIUM", 5.3, "golang.org/x/net", "v0.15.0", "0.23.0", "golang: net/http, x/net/http2: unlimited number of CONTINUATION frames causes DoS"],
]
const JAVA: Vulnerability[] = [["CVE-2022-42889", "CRITICAL", 9.8, "org.apache.commons:commons-text", "1.9", "1.10.0", "apache-commons-text: variable interpolation RCE"]]

/** `ghcr.io/acme/web:1.2` as a report names it. An image of Docker Hub's names its registry too. */
function parseImage(image: string) {
  const [path, digest] = image.split("@")
  const first = path.split("/")[0]
  const hosted = path.includes("/") && /[.:]/.test(first)
  const rest = hosted ? path.slice(first.length + 1) : path.includes("/") ? path : `library/${path}`
  const [repository, tag] = rest.split(":")
  return { registry: hosted && first !== "docker.io" ? first : "index.docker.io", repository, tag: digest ? undefined : (tag ?? "latest"), digest }
}

/** A digest an image keeps wherever it runs. */
function digestOf(image: string) {
  const r = rng(`digest/${image}`)
  return Array.from({ length: 64 }, () => r.int(0, 15).toString(16)).join("")
}

/** What an image is built on: the teams' and databases' on Debian, most of the platform's of Go alone. */
const isDebian = (image: string) => /ghcr\.io\/acme|elasticsearch|postgres|nginx|redis/.test(image)

function vulnerabilities(image: string) {
  const r = rng(`trivy/${image}`)
  const some = (from: Vulnerability[], share: number) => from.filter(() => r.next() < share)
  const found = [...(isDebian(image) ? some(DEBIAN, 0.65) : []), ...(/payments|search-api/.test(image) ? some(GO, 0.6) : isDebian(image) ? [] : some(GO, 0.3)), ...(image.includes("elasticsearch") ? JAVA : [])]
  return found
    .sort((a, b) => SEVERITIES.indexOf(a[1]) - SEVERITIES.indexOf(b[1]))
    .map(([vulnerabilityID, severity, score, resource, installedVersion, fixedVersion, title]) => ({
      fixedVersion, installedVersion, links: [], primaryLink: `https://avd.aquasec.com/nvd/${vulnerabilityID.toLowerCase()}`, resource, score, severity, target: "", title, vulnerabilityID,
    }))
}

/** One image has a key left in it: the payments worker's. */
const secrets = (image: string) =>
  image.includes("payments-worker")
    ? [
        { category: "AWS", match: "aws_access_key_id = \"********************\"", ruleID: "aws-access-key-id", severity: "CRITICAL" as const, target: "/app/config/reconcile.ini", title: "AWS Access Key ID" },
        { category: "AsymmetricPrivateKey", match: "----BEGIN RSA PRIVATE KEY-----*****-----END RSA PRIVATE KEY", ruleID: "private-key", severity: "HIGH" as const, target: "/app/test/fixtures/tls.key", title: "Asymmetric Private Key" },
      ]
    : []

function components(image: string) {
  const packages = isDebian(image)
    ? [["zlib1g", "1:1.2.13.dfsg-1", "Zlib"], ["libssl3", "3.0.13-1~deb12u1", "Apache-2.0"], ["libkrb5-3", "1.20.1-2+deb12u1", "MIT"], ["libc6", "2.36-9+deb12u7", "LGPL-2.1-only"], ["tar", "1.34+dfsg-1.2+deb12u1", "GPL-3.0-only"], ["passwd", "1:4.13+dfsg1-1+b1", "GPL-2.0-only"]].map(([name, version, license]) => ({
        name, version, license, purl: `pkg:deb/debian/${name}@${encodeURIComponent(version)}?distro=debian-12.5`,
      }))
    : [["stdlib", "v1.22.2", "BSD-3-Clause"], ["golang.org/x/net", "v0.15.0", "BSD-3-Clause"], ["golang.org/x/crypto", "v0.21.0", "BSD-3-Clause"], ["k8s.io/client-go", "v0.31.0", "Apache-2.0"]].map(([name, version, license]) => ({ name, version, license, purl: `pkg:golang/${name}@${version}` }))
  return packages.map(({ license, ...p }) => ({ "bom-ref": p.purl, licenses: [{ license: { name: license } }], supplier: {}, type: "library", ...p }))
}

// ---------------------------------------------------------------- checks

interface Check { checkID: string; severity: Severity; title: string; description: string; messages: string[]; remediation: string }
const CATEGORY = "Kubernetes Security Check"

/** The checks a pod template fails, container by container, as Trivy says them; some images are taken to run on a read-only file system. */
function failedChecks(owner: K8sObject): Check[] {
  const of = `${owner.kind} '${owner.metadata.name}'`
  const containers = (podSpec(owner)?.containers ?? []) as { name: string; image: string; resources?: { limits?: Record<string, string> }; securityContext?: Record<string, unknown> }[]
  return containers.flatMap((c) => {
    const says = (setting: string) => [`Container '${c.name}' of ${of} should set '${setting}'`]
    const agent = owner.kind === "DaemonSet"
    return [
      ...(agent ? [{ checkID: "AVD-KSV-0017", severity: "HIGH" as const, title: "Privileged", description: "Privileged containers share namespaces with the host system and do not offer any security.", messages: [`Container '${c.name}' of ${of} should set 'securityContext.privileged' to false`], remediation: "Change 'containers[].securityContext.privileged' to 'false'." }] : []),
      ...(c.securityContext?.readOnlyRootFilesystem || rng(`rootfs/${c.image}`).next() < 0.6 ? [] : [{ checkID: "AVD-KSV-0014", severity: "HIGH" as const, title: "Root file system is not read-only", description: "An immutable root file system prevents applications from writing to their local disk.", messages: says("securityContext.readOnlyRootFilesystem"), remediation: "Change 'containers[].securityContext.readOnlyRootFilesystem' to 'true'." }]),
      ...(c.securityContext?.runAsNonRoot ? [] : [{ checkID: "AVD-KSV-0012", severity: "MEDIUM" as const, title: "Runs as root user", description: "Force the running image to run as a non-root user to ensure least privileges.", messages: says("securityContext.runAsNonRoot"), remediation: "Set 'containers[].securityContext.runAsNonRoot' to true." }]),
      ...(c.resources?.limits?.cpu ? [] : [{ checkID: "AVD-KSV-0011", severity: "LOW" as const, title: "CPU not limited", description: "Enforcing CPU limits prevents DoS via resource exhaustion.", messages: says("resources.limits.cpu"), remediation: "Set a limit value under 'containers[].resources.limits.cpu'." }]),
    ]
  })
}

// ---------------------------------------------------------------- reports

const podSpec = (o: K8sObject) => (o.kind === "CronJob" ? o.spec?.jobTemplate?.spec?.template?.spec : o.spec?.template?.spec)

/** What it scans: what runs pods and nothing else it scans manages, of a Deployment its current ReplicaSet. */
export const isScanned = (o: K8sObject) =>
  (["StatefulSet", "DaemonSet"].includes(o.kind) && o.apiVersion === "apps/v1") || (o.kind === "ReplicaSet" && o.spec?.replicas > 0) || o.kind === "CronJob"

/** Every report of a workload. */
export function trivyReports(owner: K8sObject, ctx: BuildCtx, ageMs: number): K8sObject[] {
  const base = `${owner.kind.toLowerCase()}-${owner.metadata.name}`
  const report = (kind: string, container: string | undefined, body: Record<string, unknown>): K8sObject => ({
    apiVersion: `${GROUP}/v1alpha1`,
    kind,
    metadata: meta(ctx, container ? `${base}-${container}` : base, owner.metadata.namespace, ageMs, {
      labels: {
        "app.kubernetes.io/managed-by": "trivy-operator",
        "trivy-operator.resource.kind": owner.kind,
        "trivy-operator.resource.name": owner.metadata.name,
        "trivy-operator.resource.namespace": owner.metadata.namespace ?? "",
        ...(container ? { "trivy-operator.container.name": container } : {}),
      },
      annotations: { "trivy-operator.aquasecurity.github.io/report-ttl": "24h0m0s" },
      ownerReferences: [ownerRef(owner)],
    }),
    report: { scanner: SCANNER, updateTimestamp: new Date(Date.now() - ageMs).toISOString(), ...body },
  })
  const containers = (podSpec(owner)?.containers ?? []) as { name: string; image: string }[]
  const checks = failedChecks(owner).map((c) => ({ category: CATEGORY, success: false, ...c }))
  return [
    // An image that can't be pulled can't be scanned either.
    ...containers.filter((c) => !c.image.includes("3.9.0-rc.1") || !owner.metadata.name.startsWith("payments-api")).flatMap((c) => {
      const { registry, ...image } = parseImage(c.image)
      const of = { artifact: { ...image, digest: image.digest ?? `sha256:${digestOf(c.image)}` }, registry: { server: registry } }
      const found = vulnerabilities(c.image)
      const exposed = secrets(c.image)
      const parts = components(c.image)
      return [
        report("VulnerabilityReport", c.name, { ...of, os: isDebian(c.image) ? { family: "debian", name: "12.5" } : { family: "none", name: "" }, summary: summary(found, { unknown: true }), vulnerabilities: found }),
        report("ExposedSecretReport", c.name, { ...of, summary: summary(exposed), secrets: exposed }),
        report("SbomReport", c.name, { ...of, summary: { componentsCount: parts.length + 1, dependenciesCount: parts.length }, components: { bomFormat: "CycloneDX", specVersion: "1.6", version: 1, components: parts } }),
      ]
    }),
    report("ConfigAuditReport", undefined, { summary: summary(checks), checks }),
  ]
}

/** One of its benchmarks, and how the cluster does on it, by what its reports found. */
function compliance(ctx: BuildCtx, reports: K8sObject[], age: number): K8sObject[] {
  const failing = (id: string) => reports.filter((o) => o.kind === "ConfigAuditReport" && o.report.checks.some((c: Check) => c.checkID === id)).length
  const controls = [
    { id: "1.0", name: "Non-root containers", description: "Check that container is not running as root", severity: "MEDIUM", check: "AVD-KSV-0012" },
    { id: "1.1", name: "Immutable container file systems", description: "Check that container root file system is immutable", severity: "LOW", check: "AVD-KSV-0014" },
    { id: "1.2", name: "Preventing privileged containers", description: "Controls whether Pods can run privileged containers", severity: "HIGH", check: "AVD-KSV-0017" },
    { id: "1.3", name: "Share containers process namespaces", description: "Controls whether containers can share process namespaces", severity: "HIGH", check: "AVD-KSV-0008" },
    { id: "1.4", name: "Share host process namespaces", description: "Controls whether share host process namespaces", severity: "HIGH", check: "AVD-KSV-0009" },
  ]
  const benchmark = (name: string, title: string, description: string, of: typeof controls): K8sObject => {
    const controlCheck = of.map(({ id, name, severity, check }) => ({ id, name, severity, totalFail: failing(check) }))
    return {
      apiVersion: `${GROUP}/v1alpha1`,
      kind: "ClusterComplianceReport",
      metadata: meta(ctx, name, undefined, age),
      spec: {
        cron: "0 */6 * * *",
        reportType: "summary",
        compliance: {
          id: name, title, description, version: "1.0", platform: "k8s", type: name.split("-")[1],
          relatedResources: [name.includes("nsa") ? "https://www.nsa.gov/Press-Room/News-Highlights/Article/Article/2716980/nsa-cisa-release-kubernetes-hardening-guidance/" : "https://kubernetes.io/docs/concepts/security/pod-security-standards/"],
          controls: of.map(({ check, ...c }) => ({ ...c, checks: [{ id: check }] })),
        },
      },
      status: {
        summary: { failCount: controlCheck.filter((c) => c.totalFail).length, passCount: controlCheck.filter((c) => !c.totalFail).length },
        summaryReport: { id: name, title, controlCheck },
        updateTimestamp: new Date(Date.now() - 2 * HOUR).toISOString(),
      },
    }
  }
  return [
    benchmark("k8s-nsa-1.0", "National Security Agency - Kubernetes Hardening Guidance v1.0", "National Security Agency - Kubernetes Hardening Guidance", controls),
    benchmark("k8s-pss-baseline-0.1", "Kubernetes Pod Security Standards - Baseline", "Kubernetes Pod Security Standards - Baseline", controls.slice(3)),
  ]
}

/** What it says of the ClusterRoles that allow a lot. */
function clusterRoles(ctx: BuildCtx, objs: K8sObject[], age: number): K8sObject[] {
  return objs
    .filter((o) => o.kind === "ClusterRole")
    .map((o) => {
      const rules = (o.rules ?? []) as { apiGroups?: string[]; resources?: string[]; verbs?: string[] }[]
      const any = rules.some((r) => r.resources?.includes("*") && r.verbs?.includes("*"))
      const reads = rules.some((r) => (r.resources?.includes("secrets") || r.resources?.includes("*")) && r.verbs?.some((v) => ["get", "list", "watch", "*"].includes(v)))
      const checks = [
        ...(any ? [{ checkID: "AVD-KSV-0046", severity: "CRITICAL" as const, title: "Manage all resources", description: "Full control of all the resources within a cluster is dangerous.", messages: [`ClusterRole '${o.metadata.name}' shouldn't manage all resources`], remediation: "Remove '*' from 'rules.resources'. Provide specific list of resources to be managed by cluster role" }] : []),
        ...(reads ? [{ checkID: "AVD-KSV-0041", severity: "CRITICAL" as const, title: "Manage secrets", description: "Viewing secrets at the cluster-scope is akin to cluster-admin in most clusters.", messages: [`ClusterRole '${o.metadata.name}' shouldn't have access to manage resource 'secrets'`], remediation: "Manage secrets are not allowed. Remove resource 'secrets' from cluster role" }] : []),
      ].map((c) => ({ category: CATEGORY, success: false, ...c }))
      return {
        apiVersion: `${GROUP}/v1alpha1`,
        kind: "ClusterRbacAssessmentReport",
        // A ClusterRole's name may be no object name (`system:node`), so the report's is a hash.
        metadata: meta(ctx, `clusterrole-${rng(o.metadata.name).hash(10)}`, undefined, age, {
          labels: { "app.kubernetes.io/managed-by": "trivy-operator", "trivy-operator.resource.kind": "ClusterRole", "trivy-operator.resource.name-hash": rng(o.metadata.name).hash(10) },
          annotations: { "trivy-operator.resource.name": o.metadata.name },
          ownerReferences: [ownerRef(o)],
        }),
        report: { scanner: SCANNER, updateTimestamp: new Date(Date.now() - age).toISOString(), summary: summary(checks), checks },
      }
    })
}

export function trivyObjects(c: ClusterSeed, shared: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!hasTrivy(c)) return []
  // Its own random stream, so nothing seeded after it changes.
  const ctx = { ...shared, r: rng(`${c.name}/trivy`) }
  // Reports are made anew every day.
  const reports = objs.filter(isScanned).flatMap((o) => trivyReports(o, ctx, ctx.r.int(1, 22) * HOUR))
  return [...reports, ...clusterRoles(ctx, objs, 5 * HOUR), ...compliance(ctx, reports, Math.min(60, c.ageDays - 5) * DAY)]
}
