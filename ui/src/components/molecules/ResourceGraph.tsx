import { ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react"
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from "react"
import { Link } from "react-router"
import type { Intent } from "@/api/idp"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { StatusDot } from "@/components/atoms/StatusBadge"
import { scrollPageBy } from "@/lib/frame"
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
  /** It opens nothing: not drawn as something to click. */
  inert?: boolean
  /** Other nodes that lead to it beside its parent (steps it waits for too), by ID: an edge from each. Its parent is then the deepest of them. */
  after?: string[]
  children?: GraphNode[]
  /**
   * How it hangs from its parent, when not managed by it, drawn dashed.
   * Traffic flows: `selects`, picked by a selector (a Service's pods);
   * `routes`, named as a backend (an HTTPRoute's Services). `contains`
   * stays still: in it (a Namespace's objects); so does `scales`: it sets
   * how many run (a ScaledObject's Deployment). `sends` is a sender's, whose
   * traffic flows to the current node (`senders`).
   */
  relation?: "selects" | "routes" | "contains" | "scales" | "sends"
  /** Written on the edge from its parent: the paths an HTTPRoute sends to it. */
  edgeLabel?: string
  /**
   * Replaced by a sibling of the same kind (a ReplicaSet a rollout scaled
   * down, a schedule's older backups): stacked behind the last that isn't, a
   * layered card, until unfolded.
   */
  history?: boolean
  /**
   * Done, and replaced by nothing (a completed Job): stacked with its finished
   * siblings of the same kind, the first in front, until unfolded.
   */
  finished?: boolean
}

/** A point on the screen, as `getBoundingClientRect` measures it. */
export interface ScreenPoint {
  left: number
  top: number
}

const W = 264
const H = 64
const GAP_X = 56
/** Between columns when an edge carries a label, so the label fits. */
const GAP_X_LABELED = 148
const GAP_Y = 12
/** Below a stack's front card: the cards layered behind it, and its button. */
const STACK_SPACE = 32
/** How far each card of a stack is offset behind the one in front. */
const LAYER = 4

/** A front node's stack: how many are behind it, and whether they are folded away. */
interface Stack {
  /** What the reader unfolds it by: its parent and kind, so it stays open as another comes to the front. */
  key: string
  count: number
  folded: boolean
}

/**
 * Folds each node's history children behind a sibling of the same kind: the
 * last that isn't history, else the first; and its finished children behind
 * the first of them, in its place among the rest. A group holding a node in
 * `keep` (the current one, or the path to it) stays unfolded, so it is never
 * hidden.
 */
function stackHistory(root: GraphNode, unfolded: Set<string>, keep: Set<string>) {
  const stacks = new Map<string, Stack>()
  const walk = (n: GraphNode, seen: Set<string>): GraphNode => {
    if (seen.has(n.id) || !n.children?.length) return n
    const next = new Set(seen).add(n.id)
    const hidden = new Set<string>()
    // Unfolded, the rest follow a stack's front, so its button is where it was.
    const following = new Map<string, GraphNode[]>()
    for (const kind of new Set(n.children.map((c) => c.kind))) {
      const group = n.children.filter((c) => c.kind === kind)
      const stack = (what: "history" | "finished", front: GraphNode | undefined, behind: GraphNode[]) => {
        if (!front || !behind.length || stacks.has(front.id)) return
        const key = `${n.id}\n${kind}\n${what}`
        const folded = !unfolded.has(key)
        stacks.set(front.id, { key, count: behind.length, folded })
        for (const c of behind) hidden.add(c.id)
        if (!folded) following.set(front.id, behind)
      }
      if (group.some((c) => c.history) && !group.some((c) => keep.has(c.id))) {
        const front = group.findLast((c) => !c.history) ?? group[0]
        stack("history", front, group.filter((c) => c !== front && c.history))
      }
      const finished = group.filter((c) => c.finished && !c.history)
      if (!finished.some((c) => keep.has(c.id))) stack("finished", finished[0], finished.slice(1))
    }
    const children = n.children.filter((c) => !hidden.has(c.id)).flatMap((c) => [c, ...(following.get(c.id) ?? [])])
    return { ...n, children: children.map((c) => walk(c, next)) }
  }
  return { root: walk(root, new Set()), stacks }
}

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
  dashed?: boolean
  /** Traffic: the dashes move from the sender, where motion isn't reduced. */
  flowing?: boolean
  label?: string
  /** The label is over the edge's start, not its end: of several edges to one node, each has its own. */
  labelAtStart?: boolean
  /** The gap the edge crosses, for its label's room. */
  gap: number
}

/** The depths whose nodes hang from their parent by a labelled edge: the gap before them widens. */
function labelledDepths(root: GraphNode): Set<number> {
  const out = new Set<number>()
  const walk = (n: GraphNode, depth: number, seen: Set<string>) => {
    if (seen.has(n.id)) return
    seen.add(n.id)
    if (n.edgeLabel) out.add(depth)
    for (const c of n.children ?? []) walk(c, depth + 1, seen)
  }
  walk(root, 0, new Set())
  return out
}

/**
 * Left-to-right tree: each leaf takes the next row, each parent sits level
 * with its first child (so the root is in view on a tall graph), and every
 * depth is a column. `senders` are in the column before the current node,
 * beneath what manages it.
 */
function layout(root: GraphNode, collapsed: Set<string>, stacks: Map<string, Stack>, senders: GraphNode[], currentId: string | undefined) {
  // Each column's x: a wider gap before one reached by a labelled edge (an HTTPRoute's paths).
  const labelled = labelledDepths(root)
  const currentDepth = currentId ? pathTo(root, currentId).size - 1 : -1
  const sending = currentDepth >= 0 ? senders : []
  if (sending.some((s) => s.edgeLabel)) labelled.add(currentDepth)
  const gapBefore = (depth: number) => (labelled.has(depth) ? GAP_X_LABELED : GAP_X)
  // With nothing above the current node, its senders have a column of their own.
  const xs = [sending.length && currentDepth === 0 ? W + gapBefore(0) : 0]
  const xOf = (depth: number) => {
    while (xs.length <= depth) xs.push(xs[xs.length - 1] + W + gapBefore(xs.length))
    return xs[depth]
  }
  const placed: Placed[] = []
  const edges: Edge[] = []
  // Where the next leaf goes: a row each, and a stack's front room beneath for its layers and button.
  let nextY = 0
  let depths = 0
  const walk = (n: GraphNode, depth: number, seen: Set<string>): number => {
    depths = Math.max(depths, depth + 1)
    const all = (n.children ?? []).filter((c) => !seen.has(c.id))
    const kids = collapsed.has(n.id) ? [] : all
    const x = xOf(depth)
    let y: number
    if (!kids.length) {
      y = nextY
      nextY += H + GAP_Y
    } else {
      const next = new Set(seen).add(n.id)
      const ys = kids.map((k) => walk(k, depth + 1, next))
      y = ys[0]
      const gap = gapBefore(depth + 1)
      ys.forEach((cy, i) => edges.push({ from: { x: x + W, y: y + H / 2 }, to: { x: x + W + gap, y: cy + H / 2 }, dashed: !!kids[i].relation, flowing: kids[i].relation === "selects" || kids[i].relation === "routes", label: kids[i].edgeLabel, gap }))
    }
    if (stacks.has(n.id)) nextY = Math.max(nextY, y + H + STACK_SPACE + GAP_Y)
    placed.push({ node: n, x, y, hidden: all.length - kids.length })
    return y
  }
  walk(root, 0, new Set())
  // What else leads to a node: from wherever it is, if it isn't folded away.
  const at = new Map(placed.map((p) => [p.node.id, p]))
  for (const p of placed) {
    for (const id of p.node.after ?? []) {
      const from = at.get(id)
      if (from) edges.push({ from: { x: from.x + W, y: from.y + H / 2 }, to: { x: p.x, y: p.y + H / 2 }, gap: GAP_X })
    }
  }
  const current = placed.find((p) => p.node.id === currentId)
  if (current && sending.length) {
    const gap = gapBefore(currentDepth)
    const x = current.x - gap - W
    let y = placed.reduce((below, p) => (p.x === x ? Math.max(below, p.y + H + GAP_Y) : below), current.y)
    for (const node of sending) {
      placed.push({ node, x, y, hidden: 0 })
      edges.push({ from: { x: x + W, y: y + H / 2 }, to: { x: current.x, y: current.y + H / 2 }, dashed: true, flowing: true, label: node.edgeLabel, labelAtStart: true, gap })
      y += H + GAP_Y
    }
    nextY = Math.max(nextY, y)
  }
  return { placed, edges, width: xOf(Math.max(0, depths - 1)) + W, height: Math.max(H, nextY - GAP_Y) }
}

/** The nodes from the root down to `id`, or none when it isn't in the tree. */
function pathTo(root: GraphNode, id: string): Set<string> {
  const walk = (n: GraphNode, seen: Set<string>): string[] | undefined => {
    if (n.id === id) return [n.id]
    if (seen.has(n.id)) return undefined
    const next = new Set(seen).add(n.id)
    for (const c of n.children ?? []) {
      const p = walk(c, next)
      if (p) return [n.id, ...p]
    }
    return undefined
  }
  return new Set(walk(root, new Set()) ?? [])
}

/** Every node with children that isn't on `path`, nor beneath its end: the branches beside it. */
function besidePath(root: GraphNode, path: Set<string>, end: string): Set<string> {
  const out = new Set<string>()
  const walk = (n: GraphNode, seen: Set<string>) => {
    if (seen.has(n.id) || n.id === end) return
    seen.add(n.id)
    if (n.children?.length && !path.has(n.id)) out.add(n.id)
    for (const c of n.children ?? []) walk(c, seen)
  }
  walk(root, new Set())
  return out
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
 * graph is seen from (the page it is on), apart from the one selected, and
 * the graph opens on it: the branches beside its path start collapsed (not
 * what is beneath it), and it is scrolled into view, inside the graph only,
 * until the reader scrolls; or with `anchor`, to where it was on the screen
 * in the graph it was opened from, so moving between objects through their
 * graphs keeps each where it was clicked. `history` nodes stack behind their
 * active sibling of the same kind, and `finished` ones behind the first of
 * them, a `+` beneath unfolding them. `senders` send the current node traffic
 * without managing it: beside what's above it, on dashed edges flowing to it.
 */
export function ResourceGraph({
  root,
  senders,
  selectedId,
  currentId,
  anchor,
  onOpen,
  className,
  style,
  ref,
}: {
  root: GraphNode
  /** What sends traffic to the `currentId` node (a Service's routes). */
  senders?: GraphNode[]
  selectedId?: string
  currentId?: string
  /** Where on the screen (as rects are measured) the current node goes, instead of the middle. */
  anchor?: ScreenPoint
  /** Opens a node; `at` is where it is on the screen, for the next graph's `anchor`. */
  onOpen?: (node: GraphNode, at: ScreenPoint) => void
  className?: string
  style?: CSSProperties
  ref?: Ref<HTMLDivElement>
}) {
  // What the reader toggled, against the default: with `currentId`, the branches beside its path collapsed.
  const [toggled, setToggled] = useState<Set<string>>(new Set())
  const collapsed = useMemo(() => {
    const out = currentId ? besidePath(root, pathTo(root, currentId), currentId) : new Set<string>()
    for (const id of toggled) if (!out.delete(id)) out.add(id)
    return out
  }, [root, currentId, toggled])
  // Stacks the reader unfolded, by their `key`.
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set())
  const stacked = useMemo(() => stackHistory(root, unfolded, currentId ? pathTo(root, currentId) : new Set()), [root, unfolded, currentId])
  const { placed, edges, width, height } = useMemo(() => layout(stacked.root, collapsed, stacked.stacks, senders ?? [], currentId), [stacked, collapsed, senders, currentId])
  const unfold = (key: string) =>
    setUnfolded((s) => {
      const next = new Set(s)
      if (!next.delete(key)) next.add(key)
      return next
    })
  const toggle = (id: string) =>
    setToggled((s) => {
      const next = new Set(s)
      if (!next.delete(id)) next.add(id)
      return next
    })

  // The current node in the middle of the view as the tree fills in, until the reader moves it.
  const scroller = useRef<HTMLDivElement | null>(null)
  const moved = useRef(false)
  const at = currentId ? placed.find((p) => p.node.id === currentId) : undefined
  const center = useRef(() => {})
  center.current = () => {
    const el = scroller.current
    if (!el || !at || moved.current) return
    if (anchor) {
      const node = el.querySelector<HTMLElement>(`[data-graph-node="${CSS.escape(at.node.id)}"]`)
      if (!node) return
      // Rects are in the page's pixels, scrolling in the graph's: they differ in a zoomed box.
      const zoom = el.getBoundingClientRect().width / el.offsetWidth || 1
      const before = node.getBoundingClientRect()
      el.scrollTop += (before.top - anchor.top) / zoom
      el.scrollLeft += (before.left - anchor.left) / zoom
      // What the graph couldn't scroll (near its top), the page does.
      const dy = node.getBoundingClientRect().top - anchor.top
      if (Math.abs(dy) >= 1) scrollPageBy(dy)
      return
    }
    el.scrollTop = Math.max(0, at.y + H / 2 - el.clientHeight / 2)
    el.scrollLeft = Math.max(0, at.x + W / 2 - el.clientWidth / 2)
  }
  useLayoutEffect(() => center.current(), [at?.x, at?.y])
  // Its box is sized after it first lays out (down to the bottom of the screen): centre again then.
  const hasCurrent = !!currentId
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || !hasCurrent) return
    const observer = new ResizeObserver(() => center.current())
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasCurrent])
  const setRef = (el: HTMLDivElement | null) => {
    scroller.current = el
    if (typeof ref === "function") ref(el)
    else if (ref) ref.current = el
  }
  const userMoved = () => {
    moved.current = true
  }

  return (
    // The padding keeps the rings of nodes on the edge (focus, selection) clear of the scroll clip.
    <div ref={setRef} onWheel={userMoved} onPointerDown={userMoved} onKeyDown={userMoved} onTouchMove={userMoved} className={cn("-m-1 overflow-auto p-1", className)} style={style}>
      <div className="relative" style={{ width, height }}>
        <svg aria-hidden width={width} height={height} className="absolute inset-0 overflow-visible">
          {edges.map((e, i) => {
            // One that crosses several columns turns in the last gap, so it doesn't run through the nodes between.
            const mid = Math.max((e.from.x + e.to.x) / 2, e.to.x - Math.max(e.gap, GAP_X))
            return <path key={i} d={`M ${e.from.x} ${e.from.y} C ${mid} ${e.from.y}, ${mid} ${e.to.y}, ${e.to.x} ${e.to.y}`} fill="none" className={cn("stroke-border", e.flowing && "motion-safe:animate-[graph-flow_1s_linear_infinite]")} strokeWidth={1.5} strokeDasharray={e.dashed ? "4 4" : undefined} />
          })}
        </svg>
        {/* What an edge carries (an HTTPRoute's paths), above its end; a sender's, above its start. */}
        {edges.map((e, i) =>
          e.label ? (
            <div key={`label-${i}`} title={e.label} className="absolute truncate rounded bg-card px-1 font-mono text-[10px] leading-4 text-muted-foreground dark:text-muted-foreground/70" style={{ left: e.to.x - e.gap + 12, top: (e.labelAtStart ? e.from.y : e.to.y) - 20, maxWidth: e.gap - 20 }}>
              {e.label}
            </div>
          ) : null,
        )}
        {placed.map(({ node, x, y, hidden }) => {
          const box = cn(
            "absolute flex items-center gap-2.5 overflow-hidden rounded-lg border bg-card py-2 pr-3 pl-3.5 text-left shadow-xs transition-colors",
            "focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
            !node.inert && (onOpen || node.href) && "hover:border-primary/50 hover:bg-accent/40",
            node.id === currentId && "border-dashed border-primary bg-primary/5",
            node.id === selectedId && "border-solid border-primary ring-1 ring-primary",
          )
          const style = { left: x, top: y, width: W, height: H }
          const stack = stacked.stacks.get(node.id)
          const label = `${node.kind} ${node.name}${node.id === currentId ? " (this object)" : ""}${stack?.folded ? `, ${stack.count} earlier behind it` : ""}${node.relation === "selects" ? " (selected, not managed)" : node.relation === "routes" ? ` (sent traffic${node.edgeLabel ? ` for ${node.edgeLabel}` : ""})` : node.relation === "sends" ? ` (sends it traffic${node.edgeLabel ? ` for ${node.edgeLabel}` : ""})` : node.relation === "contains" ? " (in it, not managed)" : node.relation === "scales" ? " (scaled, not managed)" : ""}${node.badges?.length ? `, ${node.badges.map((b) => `${b.label} ${b.value}`).join(", ")}` : ""}`
          const count = node.children?.length ?? 0
          return (
            <div key={node.id}>
              {/* The earlier ones, layered behind the front card while folded. */}
              {stack?.folded &&
                [2, 1].map((i) => (
                  <div
                    key={i}
                    aria-hidden
                    className={cn("absolute rounded-lg border bg-card shadow-xs", i === 2 ? "opacity-50" : "opacity-80")}
                    style={{ left: x + i * LAYER, top: y + i * LAYER, width: W, height: H }}
                  />
                ))}
              {onOpen && !node.inert ? (
                <button
                  type="button"
                  data-graph-node={node.id}
                  className={box}
                  style={style}
                  aria-label={label}
                  aria-pressed={node.id === selectedId}
                  aria-current={node.id === currentId || undefined}
                  onClick={(e) => {
                    const { left, top } = e.currentTarget.getBoundingClientRect()
                    onOpen(node, { left, top })
                  }}
                >
                  <NodeBody node={node} />
                </button>
              ) : node.href && !node.inert ? (
                <Link to={node.href} data-graph-node={node.id} className={box} style={style} aria-label={label} aria-current={node.id === currentId || undefined}>
                  <NodeBody node={node} />
                </Link>
              ) : (
                <div data-graph-node={node.id} className={box} style={style} aria-label={label}>
                  <NodeBody node={node} />
                </div>
              )}
              {stack && (
                <button
                  type="button"
                  onClick={() => unfold(stack.key)}
                  aria-label={stack.folded ? `Show ${stack.count} earlier ${node.kind}${stack.count === 1 ? "" : "s"} behind ${node.name}` : `Stack the earlier ${node.kind}s behind ${node.name}`}
                  title={stack.folded ? `Show ${stack.count} earlier` : "Stack them"}
                  className="absolute z-10 flex h-5 -translate-x-1/2 items-center justify-center gap-0.5 rounded-full border bg-card dark:bg-background px-1.5 text-[10px] text-muted-foreground shadow-xs hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                  style={{ left: x + W / 2, top: y + H + 2 * LAYER + 4 }}
                >
                  {stack.folded ? (
                    <>
                      <Plus className="size-3" />
                      {stack.count}
                    </>
                  ) : (
                    <Minus className="size-3" />
                  )}
                </button>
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
