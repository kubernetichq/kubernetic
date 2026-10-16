import { ChevronLeft, ChevronRight } from "lucide-react"
import { useMemo, useState, type CSSProperties, type Ref } from "react"
import { Link } from "react-router"
import type { Intent } from "@/api/idp"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { StatusDot } from "@/components/atoms/StatusBadge"
import { cn } from "@/lib/utils"

export interface GraphBadge {
  /** What the value is (Health, Sync, Status); shown as its tooltip. */
  label: string
  value: string
  /** Status words get a dot in their intent; plain values have none. */
  intent?: Intent
}

export interface GraphNode {
  id: string
  kind: string
  name: string
  icon: string
  badges?: GraphBadge[]
  /** Where the node links to when the graph has no `onOpen`. */
  href?: string
  children?: GraphNode[]
}

const W = 264
const H = 64
const GAP_X = 56
const GAP_Y = 12

interface Placed {
  node: GraphNode
  x: number
  y: number
  /** Children hidden by collapsing this node. */
  hidden: number
}

interface Edge {
  from: { x: number; y: number }
  to: { x: number; y: number }
}

/**
 * Left-to-right tree: each leaf takes the next row, each parent sits level
 * with its first child (so the root is in view on a tall graph), and every
 * depth is a column.
 */
function layout(root: GraphNode, collapsed: Set<string>) {
  const placed: Placed[] = []
  const edges: Edge[] = []
  let rows = 0
  let depths = 0
  const walk = (n: GraphNode, depth: number, seen: Set<string>): number => {
    depths = Math.max(depths, depth + 1)
    const all = (n.children ?? []).filter((c) => !seen.has(c.id))
    const kids = collapsed.has(n.id) ? [] : all
    const x = depth * (W + GAP_X)
    let y: number
    if (!kids.length) {
      y = rows++ * (H + GAP_Y)
    } else {
      const next = new Set(seen).add(n.id)
      const ys = kids.map((k) => walk(k, depth + 1, next))
      y = ys[0]
      for (const cy of ys) edges.push({ from: { x: x + W, y: y + H / 2 }, to: { x: x + W + GAP_X, y: cy + H / 2 } })
    }
    placed.push({ node: n, x, y, hidden: all.length - kids.length })
    return y
  }
  walk(root, 0, new Set())
  return { placed, edges, width: depths * (W + GAP_X) - GAP_X, height: Math.max(1, rows) * (H + GAP_Y) - GAP_Y }
}

const RANK: Record<Intent, number> = { critical: 4, warning: 3, info: 2, good: 1, neutral: 0 }
const BAR: Record<Intent, string> = {
  good: "bg-status-good",
  warning: "bg-status-warning",
  critical: "bg-status-critical",
  info: "bg-status-info",
  neutral: "bg-transparent",
}

/** The node's worst state colours its edge, so trouble stands out across a large graph. */
function worst(badges: GraphBadge[] | undefined): Intent {
  return (badges ?? []).reduce<Intent>((w, b) => (b.intent && RANK[b.intent] > RANK[w] ? b.intent : w), "neutral")
}

function NodeBody({ node }: { node: GraphNode }) {
  return (
    <>
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1 rounded-l-lg", BAR[worst(node.badges)])} />
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/50">
        <DynamicIcon name={node.icon} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[10px] leading-none text-muted-foreground">{node.kind}</span>
        <span className="truncate font-mono text-xs leading-tight" title={node.name}>
          {node.name}
        </span>
        {!!node.badges?.length && (
          <span className="flex min-w-0 items-center gap-2 text-[11px] leading-none">
            {node.badges.map((b) => (
              <span key={b.label} title={`${b.label}: ${b.value}`} className="flex min-w-0 items-center gap-1">
                {b.intent && <StatusDot intent={b.intent} className="size-1.5" />}
                <span className={cn("truncate", !b.intent && "text-muted-foreground")}>{b.value}</span>
              </span>
            ))}
          </span>
        )}
      </span>
    </>
  )
}

/**
 * A tree of Kubernetes objects drawn as a graph, the way Argo CD draws an
 * application's resources. Nodes open through `onOpen`, else follow `href`;
 * nodes with children can be collapsed. `currentId` marks the object the
 * graph is seen from (the page it is on), apart from the one selected.
 */
export function ResourceGraph({
  root,
  selectedId,
  currentId,
  onOpen,
  className,
  style,
  ref,
}: {
  root: GraphNode
  selectedId?: string
  currentId?: string
  onOpen?: (node: GraphNode) => void
  className?: string
  style?: CSSProperties
  ref?: Ref<HTMLDivElement>
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const { placed, edges, width, height } = useMemo(() => layout(root, collapsed), [root, collapsed])
  const toggle = (id: string) =>
    setCollapsed((s) => {
      const next = new Set(s)
      if (!next.delete(id)) next.add(id)
      return next
    })

  return (
    // The padding keeps the rings of nodes on the edge (focus, selection) clear of the scroll clip.
    <div ref={ref} className={cn("-m-1 overflow-auto p-1", className)} style={style}>
      <div className="relative" style={{ width, height }}>
        <svg aria-hidden width={width} height={height} className="absolute inset-0 overflow-visible">
          {edges.map((e, i) => {
            const mid = (e.from.x + e.to.x) / 2
            return <path key={i} d={`M ${e.from.x} ${e.from.y} C ${mid} ${e.from.y}, ${mid} ${e.to.y}, ${e.to.x} ${e.to.y}`} fill="none" className="stroke-border" strokeWidth={1.5} />
          })}
        </svg>
        {placed.map(({ node, x, y, hidden }) => {
          const box = cn(
            "absolute flex items-center gap-2.5 overflow-hidden rounded-lg border bg-card py-2 pr-3 pl-3.5 text-left shadow-xs transition-colors",
            "focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
            (onOpen || node.href) && "hover:border-primary/50 hover:bg-accent/40",
            node.id === currentId && "border-dashed border-primary bg-primary/5",
            node.id === selectedId && "border-solid border-primary ring-1 ring-primary",
          )
          const style = { left: x, top: y, width: W, height: H }
          const label = `${node.kind} ${node.name}${node.id === currentId ? " (this object)" : ""}${node.badges?.length ? `, ${node.badges.map((b) => `${b.label} ${b.value}`).join(", ")}` : ""}`
          const count = node.children?.length ?? 0
          return (
            <div key={node.id}>
              {onOpen ? (
                <button type="button" className={box} style={style} aria-label={label} aria-pressed={node.id === selectedId} aria-current={node.id === currentId || undefined} onClick={() => onOpen(node)}>
                  <NodeBody node={node} />
                </button>
              ) : node.href ? (
                <Link to={node.href} className={box} style={style} aria-label={label} aria-current={node.id === currentId || undefined}>
                  <NodeBody node={node} />
                </Link>
              ) : (
                <div className={box} style={style} aria-label={label}>
                  <NodeBody node={node} />
                </div>
              )}
              {count > 0 && (
                <button
                  type="button"
                  onClick={() => toggle(node.id)}
                  aria-label={hidden ? `Show ${count} children of ${node.name}` : `Hide children of ${node.name}`}
                  title={hidden ? `Show ${count}` : "Collapse"}
                  className="absolute z-10 flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-full border bg-card dark:bg-background px-1 text-[10px] text-muted-foreground shadow-xs hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                  style={{ left: x + W - 10, top: y + H / 2 - 10 }}
                >
                  {hidden ? (
                    <>
                      {count}
                      <ChevronRight className="size-3" />
                    </>
                  ) : (
                    <ChevronLeft className="size-3" />
                  )}
                </button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
