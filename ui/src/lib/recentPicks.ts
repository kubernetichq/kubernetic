/**
 * The clusters and namespaces picked last in the top bar, newest first,
 * remembered per browser and shared by its tabs and windows: read as a list
 * opens, so nothing on screen follows them.
 */
const STORAGE_KEY = "idp.recentPicks"

export type PickKind = "cluster" | "namespace"

/** More than are shown (`SHOWN`): some are picked already, or not in the cluster on show. */
const KEPT = 20
const SHOWN = 5

const isNames = (v: unknown): v is string[] => Array.isArray(v) && v.every((n) => typeof n === "string" && n)

function stored(): Partial<Record<PickKind, string[]>> {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}")
    return { ...(isNames(v?.cluster) && { cluster: v.cluster }), ...(isNames(v?.namespace) && { namespace: v.namespace }) }
  } catch {
    return {}
  }
}

/** What was picked last, newest first. */
export const recentPicks = (kind: PickKind): string[] => stored()[kind] ?? []

/** Those of `recent` to offer: in the list, and not picked already. */
export const offeredPicks = (recent: string[], listed: (name: string) => boolean, picked: string[]) =>
  recent.filter((n) => listed(n) && !picked.includes(n)).slice(0, SHOWN)

/** Remembers a pick: what is newly picked, then what was before it, so that is the next one back. */
export function rememberPick(kind: PickKind, now: string[], before: string[]) {
  const latest = [...now.filter((n) => !before.includes(n)), ...before]
  if (!latest.length) return
  const all = stored()
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...all, [kind]: [...new Set([...latest, ...(all[kind] ?? [])])].slice(0, KEPT) }))
  } catch {
    // Storage unavailable: nothing is remembered.
  }
}
