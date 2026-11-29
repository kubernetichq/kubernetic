import { defaultFilter } from "cmdk"

/** What a search result is found by. */
export interface Searchable {
  /** What it is called: a page's title, a type's Kind. */
  label: string
  /** Its other names: a page's name, a type's resource, short names and group. */
  names: string[]
  /** What kind of result it is ("page", "type"): typing it lists them all. */
  keywords: string[]
}

/** How many results a group shows while searching. */
export const GROUP_LIMIT = 10

/**
 * How well `e` matches the search `q`, in tiers, best first: its name, a kind's
 * plural ("pods" for Pod), one of its other names, a name it begins, a word of
 * it that begins so ("autos" for HorizontalPodAutoscaler), its initials ("hpa"),
 * a name holding the search as typed, its kind ("page"). 0 is no match. Within
 * a tier the shorter label wins (the closer match). Letters picked out of order
 * across a name (cmdk's fuzzy score) are `loose`: worth something only where
 * nothing matches as typed (`rankAll`).
 */
export function rank(e: Searchable, q: string): { score: number; loose: boolean } {
  const s = q.trim().toLowerCase()
  if (!s) return { score: 1, loose: false }
  const label = e.label.toLowerCase()
  const names = e.names.map((n) => n.toLowerCase())
  const near = 1 / (1 + label.length)
  const tier = ((): number => {
    if (label === s) return 100
    if (`${label}s` === s || `${label}es` === s) return 90
    if (names.includes(s)) return 80
    if (label.startsWith(s)) return 70
    if (words(e.label).some((w) => w.startsWith(s))) return 60
    if (names.some((n) => n.startsWith(s))) return 55
    if (s.length >= 2 && initials(e.label).startsWith(s)) return 50
    if (label.includes(s)) return 40
    if (names.some((n) => n.includes(s))) return 30
    if (s.length >= 3 && e.keywords.some((k) => k.startsWith(s))) return 20
    return 0
  })()
  if (tier) return { score: tier + near, loose: false }
  const fuzzy = defaultFilter([e.label, ...e.names].join(" "), s)
  return { score: fuzzy > 0.1 ? fuzzy * 10 + near : 0, loose: true }
}

/** Each group's matches, best first and at most `GROUP_LIMIT`, the group with the best match first; loose matches only when nothing else matched. */
export function rankAll<E extends Searchable, G extends { entries: E[] }>(groups: G[], q: string): G[] {
  if (!q.trim()) return groups
  const ranked = groups.map((g) => ({ g, hits: g.entries.map((e) => ({ e, ...rank(e, q) })).filter((h) => h.score > 0) }))
  const strict = ranked.some((r) => r.hits.some((h) => !h.loose))
  return ranked
    .map(({ g, hits }) => {
      const kept = (strict ? hits.filter((h) => !h.loose) : hits).sort((a, b) => b.score - a.score)
      return { g, best: kept[0]?.score ?? 0, entries: kept.slice(0, GROUP_LIMIT).map((h) => h.e) }
    })
    .filter((r) => r.entries.length > 0)
    .sort((a, b) => b.best - a.best)
    .map(({ g, entries }) => ({ ...g, entries }))
}

/** A label's words, lowercased: split at spaces, dashes, dots and camelCase ("PodDisruptionBudget": pod, disruption, budget). */
function words(label: string): string[] {
  return label
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[\s\-_./&]+/)
    .filter(Boolean)
}

/** The first letter of each word: "pdb" for PodDisruptionBudget. */
function initials(label: string): string {
  return words(label)
    .map((w) => w[0])
    .join("")
}
