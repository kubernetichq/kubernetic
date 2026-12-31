// The graph an object keeps of the steps it went through (an Argo Workflow's
// `status.nodes`), laid out as a tree each step appears in once: beneath the
// deepest of those that lead to it, so it is drawn after all of them, with
// `after` naming the others.

import type { StepsSpec } from "@/api/idp"
import type { GraphNode } from "@/components/molecules/ResourceGraph"
import { getPath } from "./path"

/** The steps nothing leads to, each with what follows it. `listed` is a map by ID, or a list of steps with an `id`; `node` draws one. */
export function stepGraph(listed: unknown, spec: Pick<StepsSpec, "next" | "kind" | "through">, node: (id: string, step: unknown) => GraphNode): GraphNode[] {
  const steps = new Map<string, unknown>(
    Array.isArray(listed) ? listed.map((s) => [String(s?.id), s]) : listed && typeof listed === "object" ? Object.entries(listed) : [],
  )
  const through = new Set(spec.through ?? [])
  const nextOf = (id: string): string[] => {
    const next = getPath(steps.get(id), spec.next)
    return Array.isArray(next) ? next.map(String).filter((n) => steps.has(n)) : []
  }
  const drawn = (id: string) => !through.has(String(getPath(steps.get(id), spec.kind)))

  /** The first drawn steps from these on, past those that only group others. */
  const reach = (ids: string[], seen = new Set<string>()): string[] =>
    ids.flatMap((id) => {
      if (seen.has(id)) return []
      seen.add(id)
      return drawn(id) ? [id] : reach(nextOf(id), seen)
    })
  const following = new Map([...steps.keys()].filter(drawn).map((id) => [id, reach(nextOf(id)).filter((n) => n !== id)]))

  // In the order given: those nothing leads to start it (the first, and one run on exit, which nobody names).
  const led = new Set([...steps.keys()].flatMap(nextOf))
  const starts = reach([...steps.keys()].filter((id) => !led.has(id)))

  // How deep each is: past the deepest that leads to it. A loop, which none should have, stops at what is on the way.
  const depth = new Map<string, number>()
  const parents = new Map<string, string[]>()
  for (const [id, next] of following) for (const n of next) parents.set(n, [...(parents.get(n) ?? []), id])
  const depthOf = (id: string, way: Set<string>): number => {
    const known = depth.get(id)
    if (known !== undefined) return known
    const before = (parents.get(id) ?? []).filter((p) => !way.has(p))
    const d = before.length ? 1 + Math.max(...before.map((p) => depthOf(p, new Set(way).add(id)))) : 0
    depth.set(id, d)
    return d
  }
  const children = new Map<string, string[]>()
  const after = new Map<string, string[]>()
  const tops: string[] = []
  for (const id of following.keys()) {
    const d = depthOf(id, new Set())
    const [parent, ...others] = (parents.get(id) ?? []).filter((p) => depthOf(p, new Set()) < d).sort((a, b) => depthOf(b, new Set()) - depthOf(a, new Set()))
    if (parent === undefined) tops.push(id)
    else children.set(parent, [...(children.get(parent) ?? []), id])
    if (others.length) after.set(id, others)
  }
  // Beside each other by name: a map's own order says nothing.
  const nodes = new Map([...following.keys()].map((id) => [id, node(id, steps.get(id))]))
  const place = (id: string): GraphNode => ({ ...nodes.get(id)!, after: after.get(id)?.map((o) => nodes.get(o)!.id), children: (children.get(id) ?? []).map(place).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) })
  const first = (id: string) => starts.indexOf(id)
  return tops.sort((a, b) => first(a) - first(b)).map(place)
}
