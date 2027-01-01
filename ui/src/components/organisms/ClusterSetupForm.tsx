import { Loader2, Plus } from "lucide-react"
import { useState } from "react"
import { useCan, useCreateResources } from "@/api/hooks"
import { HUB_CLUSTER, IDP_GROUP, IDP_VERSION, type ClusterEnvironment, type ClusterMetricsSource, type ClusterSpec } from "@/api/idp"
import type { ClusterCandidate, K8sObject } from "@/api/types"
import { ErrorState } from "@/components/molecules/ErrorState"
import { NO_PERMISSION, PermissionGate } from "@/components/molecules/PermissionGate"
import { SelectField } from "@/components/molecules/SelectField"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { metricsSourcesProblem } from "@/lib/metricsSource"
import { MonitoringDiscovery } from "./MonitoringDiscovery"

const ENVIRONMENTS: ClusterEnvironment[] = ["management", "production", "staging", "development"]
const PROVIDERS: ClusterSpec["provider"][] = ["gke", "eks", "aks", "kind", "k3s", "openshift"]

interface Draft {
  displayName: string
  environment: ClusterEnvironment
  provider: ClusterSpec["provider"]
  region: string
  /** `undefined`: not decided yet; `null`: none. */
  metrics: ClusterMetricsSource[] | null | undefined
}

const draftFor = (c: ClusterCandidate | undefined): Draft => ({
  displayName: c?.name ?? "",
  environment: c?.hub ? "management" : "development",
  provider: c?.provider ?? "gke",
  region: "",
  metrics: undefined,
})

/** The `Cluster` that registers a candidate, as the user filled it in. */
export function clusterObject(c: ClusterCandidate, d: Draft): K8sObject {
  const spec: ClusterSpec = {
    displayName: d.displayName.trim() || c.name,
    provider: d.provider,
    region: d.region.trim() || "unknown",
    environment: d.environment,
    server: c.server,
    ...(d.metrics?.length ? { metrics: d.metrics } : {}),
  }
  return { apiVersion: `${IDP_GROUP}/${IDP_VERSION}`, kind: "Cluster", metadata: { name: c.name }, spec }
}

/**
 * Registers one of the clusters the IDP reaches by name, with a `Cluster` on
 * the hub, created as the user: its details, and where its metrics come from,
 * picked from what discovery finds when the user asks. `candidates` are those
 * not registered yet; with one, it is the one registered.
 */
export function ClusterSetupForm({ candidates, onRegistered }: { candidates: ClusterCandidate[]; onRegistered: (name: string) => void }) {
  const [name, setName] = useState(candidates[0]?.name ?? "")
  const candidate = candidates.find((c) => c.name === name)
  const [draft, setDraft] = useState<Draft>(() => draftFor(candidates[0]))
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))
  const create = useCreateResources()
  const allowed = useCan("create", { cluster: HUB_CLUSTER, group: IDP_GROUP, resource: "clusters", namespaced: false })

  if (!candidate) return <p className="text-sm text-muted-foreground">Every cluster the portal can reach is registered.</p>

  const pick = (next: string) => {
    setName(next)
    setDraft(draftFor(candidates.find((c) => c.name === next)))
    create.reset()
  }
  const register = () => create.mutate({ cluster: HUB_CLUSTER, objects: [clusterObject(candidate, draft)] }, { onSuccess: () => onRegistered(candidate.name) })
  const busy = create.isPending

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault()
        if (!metricsSourcesProblem(draft.metrics)) register()
      }}
    >
      <section className="flex flex-col gap-4">
        <h2 className="text-sm font-semibold">Cluster</h2>
        {candidates.length > 1 ? (
          <SelectField
            id="cluster-name"
            label="Cluster"
            value={name}
            onChange={pick}
            disabled={busy}
            options={candidates.map((c) => ({ value: c.name, label: <span className="font-mono">{c.hub ? `${c.name} (hub)` : c.name}</span> }))}
          />
        ) : null}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Name</dt>
          <dd className="font-mono">{candidate.name}</dd>
          <dt className="text-muted-foreground">API server</dt>
          <dd className="font-mono break-all">{candidate.server || "-"}</dd>
        </dl>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field id="cluster-display-name" label="Display name">
            <Input id="cluster-display-name" value={draft.displayName} onChange={(e) => set({ displayName: e.target.value })} disabled={busy} />
          </Field>
          <Field id="cluster-region" label="Region">
            <Input id="cluster-region" value={draft.region} placeholder="europe-west1" onChange={(e) => set({ region: e.target.value })} disabled={busy} />
          </Field>
          <SelectField
            id="cluster-environment"
            label="Environment"
            value={draft.environment}
            onChange={(v) => set({ environment: v as ClusterEnvironment })}
            disabled={busy}
            options={ENVIRONMENTS.map((v) => ({ value: v, label: v }))}
          />
          <SelectField
            id="cluster-provider"
            label="Provider"
            value={draft.provider}
            onChange={(v) => set({ provider: v as ClusterSpec["provider"] })}
            disabled={busy}
            options={PROVIDERS.map((v) => ({ value: v, label: v }))}
          />
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold">Monitoring</h2>
        <MonitoringDiscovery key={candidate.name} cluster={candidate.name} value={draft.metrics} onChange={(metrics) => set({ metrics })} disabled={busy} />
      </section>

      {create.isError && <ErrorState error={create.error} className="rounded-md border py-6" />}

      <div className="flex justify-end">
        <PermissionGate allowed={allowed} reason={`${NO_PERMISSION} Registering a cluster creates a Cluster on the hub.`}>
          <Button type="submit" disabled={!allowed || busy || !!metricsSourcesProblem(draft.metrics)}>
            {busy ? <Loader2 className="animate-spin" /> : <Plus />} Register {candidate.name}
          </Button>
        </PermissionGate>
      </div>
    </form>
  )
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  )
}
