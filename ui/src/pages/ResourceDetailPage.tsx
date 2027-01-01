import { useMemo } from "react"
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router"
import { useDiscovery, useResourceList } from "@/api/hooks"
import { useView } from "@/api/idpHooks"
import { useScreenScope } from "@/app/scope"
import { EXPLORE_ICON } from "@/components/atoms/DynamicIcon"
import { PageHeader } from "@/components/molecules/PageHeader"
import { RowSteps, useArrowSteps } from "@/components/molecules/RowSteps"
import { DetailsPanelProvider } from "@/components/organisms/detailsPanel"
import { ResourceDetail } from "@/components/organisms/ResourceDetail"
import { CLUSTER_SCOPED, isClusterObject, paths, segmentToGroup } from "@/lib/routing"
import { typeKey } from "@/lib/k8s"
import { rememberedListRows, rowRefOf, sameRow, type ListPlace, type RowRef } from "@/lib/listRows"

export function ResourceDetailPage() {
  const p = useParams()
  // The open tab is in the URL (`?tab=view:metrics`), to link to and to come back to.
  const [params, setParams] = useSearchParams()
  const tab = params.get("tab") ?? undefined
  const setTab = (next: string) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev)
        p.set("tab", next)
        return p
      },
      { replace: true },
    )
  const ref = {
    cluster: p.cluster!,
    group: segmentToGroup(p.group!),
    version: p.version!,
    resource: p.resource!,
    namespace: p.namespace === CLUSTER_SCOPED ? undefined : p.namespace,
    name: p.name!,
  }
  // The scope shows where the object is, and nothing else can be picked.
  useScreenScope({
    uses: { cluster: true, namespace: !!ref.namespace },
    pinned: { cluster: ref.cluster, ...(ref.namespace ? { namespace: ref.namespace } : {}) },
    locked: true,
  })
  // Its type by its Kind, as its list's title names it; by its key until discovery answers.
  const discovery = useDiscovery(ref.cluster)
  const kind = discovery.data?.find((t) => t.group === ref.group && t.resource === ref.resource)?.kind ?? typeKey(ref)
  // ↑/↓ go through the rows of the list it was opened from; opened by URL, its namespace's.
  const navigate = useNavigate()
  const { siblings, place } = useSiblings(ref)
  const index = siblings.findIndex((r) => sameRow(r, ref))
  // Stepping keeps the open tab, so the same view of each row can be read in turn.
  const go = (r: RowRef | undefined) => {
    if (!r) return
    const to = paths.object({ ...ref, ...r })
    navigate(tab ? `${to}?tab=${encodeURIComponent(tab)}` : to, { replace: true })
  }
  const prev = index > 0 ? siblings[index - 1] : undefined
  const next = index >= 0 ? siblings[index + 1] : undefined
  useArrowSteps(() => go(prev), () => go(next))
  // One page per cluster: its explorer.
  if (isClusterObject(ref)) return <Navigate to={paths.explore(ref.name)} replace />
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        icon={EXPLORE_ICON}
        crumbs={[
          { label: "Explore", to: paths.explore(ref.cluster) },
          { label: ref.cluster, to: paths.explore(ref.cluster) },
          // Back to the list it was opened from (all namespaces, every cluster), else its namespace's.
          { label: kind, to: place ? paths.list({ ...ref, cluster: place.cluster }, place.namespace || undefined) : paths.list(ref, ref.namespace || undefined) },
          { label: ref.name },
        ]}
        actions={index >= 0 && <RowSteps index={index} count={siblings.length} onPrev={prev && (() => go(prev))} onNext={next && (() => go(next))} />}
      />
      <DetailsPanelProvider>
        <ResourceDetail key={paths.object(ref)} objRef={ref} tab={tab} onTabChange={setTab} />
      </DetailsPanelProvider>
    </div>
  )
}

/**
 * The rows its type's list last showed and where that list was, when this
 * object is among them; else its namespace's (or cluster's), as listed, and no place.
 */
function useSiblings(ref: RowRef & { group: string; version: string; resource: string }): { siblings: RowRef[]; place?: ListPlace } {
  const remembered = rememberedListRows(typeKey(ref))
  const among = remembered?.rows.some((r) => sameRow(r, ref)) ? remembered : undefined
  const labelSelector = useView(ref.group, ref.resource)?.spec.labelSelector
  const list = useResourceList(among ? null : { cluster: ref.cluster, group: ref.group, version: ref.version, resource: ref.resource, namespace: ref.namespace, ...(labelSelector ? { labelSelector } : {}) })
  return useMemo(() => (among ? { siblings: among.rows, place: among.place } : { siblings: (list.data?.items ?? []).map((o) => rowRefOf(o)) }), [among, list.data])
}
