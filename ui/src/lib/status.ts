import type { Intent } from "@/api/idp"

const GOOD = new Set([
  "running", "ready", "true", "healthy", "synced", "bound", "active",
  "available", "normal", "established", "issued", "connected",
  // CloudNativePG
  "cluster in healthy state",
  // cert-manager
  "valid", "keypairverified", "acmeaccountregistered", "isready",
  // External Secrets
  "secretsynced",
  // Sealed Secrets
  "unsealed",
  // Kyverno policy results
  "pass",
  // Gatekeeper: nothing its audit found breaks a constraint
  "compliant",
  // Trivy: a report that found nothing
  "clean",
  // Crossplane
  "healthypackagerevision",
  // Prometheus Operator and grafana-operator
  "accepted", "synchronized",
  // Vertical Pod Autoscaler
  "provided",
  // Velero's schedules
  "enabled",
  // OpenShift: a route its router took, nodes on the configuration they are to have
  "admitted", "updated",
  // Operator Lifecycle Manager: nothing newer in its channel
  "atlatestknown",
])
// Ran and finished: blue, so a pod that is done never reads as one still running.
const INFO = new Set(["succeeded", "completed", "complete", "successful"])
const WARNING = new Set([
  "pending", "progressing", "containercreating", "outofsync", "unknown", "terminating", "suspended",
  "podinitializing", "degraded-partial", "scaleddown", "warning", "missing", "renewing", "dependencynotready",
  // A PersistentVolume whose claim is gone: the disk is kept but nothing can bind it
  "released",
  // CloudNativePG, while it works on a cluster or a backup
  "setting up primary", "creating a new replica", "waiting for the instances to become active", "upgrading cluster",
  "switchover in progress", "failing over", "started", "finalizing",
  // cert-manager, while it issues
  "processing", "issuing", "renewing", "doesnotexist",
  // Kyverno: a rule that fails without being scored
  "warn",
  // MetalLB: a pool with no address left to give
  "full",
  // Gatekeeper: something already there breaks a constraint
  "violated",
  // Trivy: the severity of a finding, one below critical
  "high",
  // Crossplane, while the cloud creates or deletes a resource, or when reconciling is paused
  "creating", "deleting", "reconcilepaused", "unknownpackagerevisionhealth", "inactivepackagerevision",
  // Prometheus Operator: a replica down, a resource no server selects, reconciling paused; grafana-operator: no instance takes it
  "somepodsnotready", "notselected", "paused", "nomatchinginstance",
  // OpenTelemetry Operator: a collector it was told to leave alone
  "unmanaged",
  // VPA, while it gathers samples; Calico's and Cilium's disabled pools; a Cilium endpoint on its way
  "lowconfidence", "nopodsmatched", "disabled", "waiting-for-identity", "regenerating", "restoring",
  // Crunchy Data's PGO: a cluster shut down on purpose; a major upgrade waiting on its annotation or the cluster to stop
  "shutdown", "pgupgradenotallowed", "pgclusternotshutdown", "pgupgradeprogressing",
  // Velero, while it backs up or restores, and one that left some of it out
  "queued", "readytostart", "inprogress", "waitingforpluginoperations", "waitingforpluginoperationspartiallyfailed",
  "finalizingpartiallyfailed", "partiallyfailed", "prepared", "canceling",
  // Karpenter: a node on its way, one whose NodePool or class changed since, a pool whose nodes don't join
  "launching", "registering", "initializing", "drifted", "nodesnotjoining", "startuptaintsexist", "knownephemeraltaintsexist", "resourcenotregistered",
  // KEDA: a trigger can't be read, so the fallback's replicas run, or the other triggers decide alone
  "fallback", "partialtriggererror", "hpametricsunavailable", "failedgetexternalmetric", "failedgetresourcemetric",
  // Tekton: a run on its way, held, or being stopped
  "pipelinerunpending", "taskrunpending", "resolvingpipelineref", "resolvingtaskref", "resolvingstepactionref", "toberetried",
  "pipelinerunstopping", "cancelledrunningfinally", "stoppedrunningfinally", "pipelineruntimeoutrunningfinally", "exceedednoderesources", "exceededresourcequota",
  // Argo Rollouts: an analysis that could say neither yes nor no
  "inconclusive",
  // Longhorn: a volume on its way, and a node or a disk told to take no replica
  "attaching", "detaching", "evicting", "schedulingdisabled", "kubernetesnodecordoned",
  // Cluster API and OpenShift: a cluster or a machine on its way, machines being replaced, added or removed
  "provisioning", "rollingout", "scalingup", "scalingdown", "updating",
  // Strimzi: a connector's task no worker has taken yet
  "unassigned",
  // Operator Lifecycle Manager: an operator on its way, waiting for approval, or cut off from its upgrades
  "installing", "installready", "replacing", "planning", "requiresapproval", "upgradepending", "upgradeavailable", "catalogsourcesunhealthy", "connecting",
])
const CRITICAL = new Set([
  // Tekton: a run it couldn't start as it is, one that took too long, a step that failed
  "couldntgetpipeline", "couldntgettask", "couldntgetpipelineresult", "parametermissing", "parametertypemismatch", "paramarrayindexinginvalid", "objectparameterkeysmissing",
  "invalidparamvalue", "invalidworkspacebindings", "invalidtaskrunspecs", "invalidtaskresultreference", "invalidmatrixparametertypes", "invalidpipelineresourcebindings", "pipelinevalidationfailed",
  "pipelineinvalidgraph", "createrunfailed", "requiredworkspacemarkedoptional", "resourceverificationfailed", "pipelineruntimeout", "taskruntimeout",
  "pipelineruncouldntcancel", "pipelineruncouldnttimeout", "taskrunimagepullfailed", "createcontainerconfigerror", "podcreationfailed", "podadmissionfailed",
  "taskrunresolutionfailed", "taskrunvalidationfailed", "taskrunstoppedsidecarfailed", "taskrunresultlargerthanallowedlimit", "podevicted", "stepoom", "stepfailed", "sidecaroom", "sidecarfailed", "initcontainerfailed", "initcontaineroom",
  // Argo Workflows: a schedule that can't start its workflow
  "specerror", "submissionerror",
  // Sealed Secrets: no key of the controller's opens it, a Secret of its name is someone else's, or its Secret couldn't be written
  "unsealfailed", "secretnotmanaged", "updatefailed",
  // Karpenter: what keeps a pool or a node class from launching, and a node from coming up
  "nodeclassnotready", "nodeclassnotfound", "nodeclassterminating", "nodepoolvalidationfailed", "aminotfound", "unsupportedalias",
  "subnetsnotfound", "securitygroupsnotfound", "launchfailed", "multiplenodesfound",
  "failed", "crashloopbackoff", "error", "degraded", "notready", "false", "unreachable", "imagepullbackoff",
  // A container the kubelet can't create or start
  "evicted", "containerstatusunknown", "createcontainererror", "runcontainererror", "invalidimagename", "errimageneverpull", "starterror", "containercannotrun",
  "errimagepull", "lost", "oomkilled", "unavailable", "expired", "forbidden",
  // Flux reasons
  "buildfailed", "reconciliationfailed", "healthcheckfailed", "artifactfailed", "installfailed", "upgradefailed",
  "authenticationfailed", "gitoperationfailed", "retriesexceeded",
  // CloudNativePG
  "walarchivingfailing", "continuousarchivingfailing", "lastbackupfailed",
  // Crunchy Data's PGO
  "pgupgradefailed",
  // cert-manager
  "invalid", "errored", "denied", "errgetkeypair", "errinitissuer", "errregisteracmeaccount",
  // External Secrets
  "secretsyncederror", "invalidproviderconfig", "validationfailed",
  // Kyverno policy results
  "fail",
  // Trivy: the severity of a finding
  "critical",
  // Crossplane
  "reconcileerror", "unhealthypackagerevision", "composedresourceerror",
  // Prometheus Operator and grafana-operator
  "nopodready", "invalidconfiguration", "rejected", "applyfailed",
  // VPA; Cilium endpoints and load balancer pools
  "configunsupported", "not-ready", "disconnected", "conflict",
  // Velero: a backup, restore or schedule it won't run as it is
  "failedvalidation",
  // Longhorn: a volume with no replica left, a replica with no disk to live on, and what keeps replicas off a node or a disk
  "faulted", "unscheduled", "unschedulable", "managerpoddown", "managerpodmissing", "kubernetesnodegone", "kubernetesnodenotready",
  "kubernetesnodepressure", "nodenotready", "diskunschedulable", "diskpressure", "disknotready", "diskfilesystemchanged", "nodiskinfo", "diskserviceunreachable",
  // Cluster API: a machine its health check gave up on, too many of them to replace any, a class that can't be used
  "unhealthy", "remediationstopped", "refversionsnotuptodate", "variablediscoveryfailed",
  // OpenShift: an update that can't go on, and why a router refuses a route
  "failing", "hostalreadyclaimed", "nohostvalue", "invalidhost", "extendedvalidationfailed",
  // Operator Lifecycle Manager: a version it can't choose, fetch or install, a catalog that doesn't answer, more than one OperatorGroup
  "resolutionfailed", "bundleunpackfailed", "installplanfailed", "transient_failure", "multipleoperatorgroupsfound",
  // KEDA: nothing scales it, a CloudEventSource that can't deliver, and the HTTP add-on's routes
  "scaledobjectcheckfailed", "scaledjobcheckfailed", "triggererror", "errorscalingtarget", "errorgettingcurrentreplicas",
  "kedajobcreatefailed", "cloudeventsourcefailed", "createerror",
  // Knative: a revision that never came up, a service left with an older one or none, a broker or trigger that takes or delivers nothing
  "containermissing", "revisionfailed", "revisionmissing", "progressdeadlineexceeded", "channeltemplatefailed", "brokerdoesnotexist", "unable to get the subscriber's uri",
])

/** Maps a status word to an intent. Unknown words are neutral. */
export function intentOf(value: unknown, overrides?: Record<string, Intent>): Intent {
  if (value == null || value === "") return "neutral"
  const s = String(value)
  if (overrides?.[s]) return overrides[s]
  // kubectl's, of a pod: what an init container is at (`Init:CrashLoopBackOff`, `Init:0/2`), and one that ended with no reason.
  const k = s.toLowerCase().replace(/^init:/, "")
  if (/^(exitcode|signal):/.test(k)) return "critical"
  if (k !== s.toLowerCase() && /^\d+\/\d+$/.test(k)) return "warning"
  if (GOOD.has(k)) return "good"
  if (INFO.has(k)) return "info"
  if (WARNING.has(k)) return "warning"
  if (CRITICAL.has(k)) return "critical"
  return "neutral"
}
