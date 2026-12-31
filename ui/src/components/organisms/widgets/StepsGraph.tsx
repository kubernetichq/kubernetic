import { useMemo } from "react"
import { useResourceLists } from "@/api/hooks"
import type { TreeSteps, TreeWidget } from "@/api/idp"
import type { ClusterObject, ListQuery } from "@/api/types"
import { iconForKind } from "@/components/atoms/DynamicIcon"
import { ResourceGraph, type GraphNode } from "@/components/molecules/ResourceGraph"
import { useFillHeight } from "@/hooks/use-fill-height"
import { parseApiVersion } from "@/lib/k8s"
import { getPath } from "@/lib/path"
import { paths } from "@/lib/routing"
import { stepGraph } from "@/lib/stepGraph"
import { useDetailsPanel, usePanelRow, usePanelShowing } from "../detailsPanel"
import { useBound } from "./pageState"
import { liveBadge } from "./treeNodes"
import { badgesOf } from "./TreeWidget"
import { WidgetFrame } from "./WidgetFrame"

const PODS = { group: "", version: "v1", resource: "pods" }

/** The steps an object went through, as it keeps them itself: see `TreeWidget.steps` in `api/idp.ts`. */
export function StepsGraph({ widget, steps, source }: { widget: TreeWidget; steps: TreeSteps; source: ClusterObject }) {
  const panel = useDetailsPanel()
  const [graphRef, toBottom] = useFillHeight<HTMLDivElement>({ gap: 45 })
  const { value: query, missing } = useBound(steps.pods?.query)
  const [pods] = useResourceLists(query && !missing.length ? [query as ListQuery] : [])

  const { root, podOf } = useMemo(() => {
    const byStep = new Map((pods?.data?.items ?? []).flatMap((p) => {
      const id = getPath(p, steps.pods?.by)
      return id ? [[String(id), p] as const] : []
    }))
    const podOf = new Map<string, ClusterObject>()
    const node = (id: string, step: unknown): GraphNode => {
      const kind = String(getPath(step, steps.kind) ?? "Step")
      const pod = byStep.get(id)
      if (pod) podOf.set(id, pod)
      return {
        id,
        kind,
        name: String(getPath(step, steps.name) ?? id),
        icon: steps.icons?.[kind] ?? iconForKind(kind),
        badges: badgesOf(widget.badges, step),
        inert: !pod,
        href: pod && `${paths.objectOf({ cluster: pod.$cluster, ...PODS }, pod)}?tab=logs`,
      }
    }
    const { group } = parseApiVersion(source.apiVersion)
    const top: GraphNode = { id: `${source.kind}/${source.metadata.name}`, kind: source.kind, name: source.metadata.name, icon: iconForKind(source.kind, group), badges: widget.rootBadges ? badgesOf(widget.rootBadges, source) : liveBadge(source), inert: true }
    return { root: { ...top, children: stepGraph(getPath(source, steps.path), steps, node) }, podOf }
  }, [source, steps, widget.badges, widget.rootBadges, pods?.data])

  const row = usePanelRow(widget.id)
  const opened = usePanelShowing(widget.id) ? row : undefined
  const selectedId = opened && [...podOf].find(([, p]) => p.metadata.uid === opened.metadata.uid)?.[0]
  // Inside the details panel there is no panel left to open into: a step links to its pod's page instead.
  const onOpen = panel.enabled
    ? (n: GraphNode) => {
        const pod = podOf.get(n.id)
        if (pod) panel.open({ source: widget.id, type: PODS, row: pod })
      }
    : undefined

  return (
    <WidgetFrame title={widget.title} description={widget.description}>
      <div className="flex flex-col gap-3">
        <ResourceGraph ref={graphRef} root={root} selectedId={selectedId} onOpen={onOpen} style={widget.fill ? { height: toBottom } : { maxHeight: toBottom ?? 420 }} />
        {!root.children.length && <p className="text-xs text-muted-foreground">{widget.emptyText ?? `${source.kind} ${source.metadata.name} has gone through no step.`}</p>}
      </div>
    </WidgetFrame>
  )
}
