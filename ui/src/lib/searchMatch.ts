import { defaultFilter } from "cmdk"

/** What a search result is found by. */
export interface Searchable {
  /** What it is called: a page's title, a type's Kind. */
  label: string
  /** Its other names: a page's name, a type's resource, short names and group. */
  names: string[]
  /** What kind of result it is ("page", "type"): typing it whole, or its plural, lists them all. */
  keywords: string[]
}

/** How many results a group shows while searching. */
export const GROUP_LIMIT = 10

/** How `rank` found an entry: `level` first, then its group's place (`rankAll`), then `fine`. */
export interface Match {
  /** 5 its name (either number), 4 an alias or a name it begins, 3 a word or initials it begins, 2 a name holding it, 1 its kind; 0 is loose. */
  level: number
  /** Within a level (0–2), the closer match: an alias over a name it begins. Loose, cmdk's fuzzy score (0–1). */
  fine: number
  /** Letters picked out of order across a name: worth something only where nothing matches as typed. */
  loose: boolean
}

/**
 * How `e` matches the search `q`, or null for not at all. Best first: its name,
 * singular or plural ("pods" for Pod, "certificate" for Certificates); an alias
 * ("deploy") or a name it begins; a word of it that begins so ("autos" for
 * HorizontalPodAutoscaler), another name it begins, its initials ("hpa"); a
 * name holding the search as typed; its kind, typed whole ("page", "pages"), so a
 * word half typed only narrows. Else letters picked out
 * of order across its names (cmdk's fuzzy score), `loose`.
 */
export function rank(e: Searchable, q: string): Match | null {
  const s = q.trim().toLowerCase()
  const label = e.label.toLowerCase()
  const names = e.names.map((n) => n.toLowerCase())
  const strict = (level: number, fine = 0): Match => ({ level, fine, loose: false })
  if (label === s || plural(label) === s || plural(s) === label) return strict(5)
  if (names.includes(s)) return strict(4, 1)
  if (label.startsWith(s)) return strict(4)
  if (words(e.label).some((w) => w.startsWith(s))) return strict(3, 2)
  if (names.some((n) => n.startsWith(s))) return strict(3, 1)
  if (s.length >= 2 && initials(e.label).startsWith(s)) return strict(3)
  if (label.includes(s)) return strict(2, 1)
  if (names.some((n) => n.includes(s))) return strict(2)
  if (e.keywords.some((k) => k === s || plural(k) === s)) return strict(1)
  const fuzzy = defaultFilter([e.label, ...e.names].join(" "), s)
  return fuzzy > 0.1 ? { level: 0, fine: fuzzy, loose: true } : null
}

/**
 * Each group's matches, best first and at most `GROUP_LIMIT`, the group with the
 * best match first; loose matches only when nothing else matched. Matches of a
 * level go by group before anything finer, the group given first going first:
 * Pages before resource types, so "cert" finds the Certificates page (a name it
 * begins) before the Certificate type (an alias). Then the shorter label, the
 * closer match.
 */
export function rankAll<E extends Searchable, G extends { entries: E[] }>(groups: G[], q: string): G[] {
  if (!q.trim()) return groups
  const ranked = groups.map((g, i) => ({
    g,
    hits: g.entries.flatMap((e) => {
      const m = rank(e, q)
      if (!m) return []
      const place = groups.length - i
      return [{ e, loose: m.loose, score: m.level * 1000 + place * 100 + m.fine * 10 + 1 / (1 + e.label.length) }]
    }),
  }))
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

/** A word's plural, as Kubernetes makes a resource of a Kind: Pod pods, Ingress ingresses, Policy policies. */
function plural(w: string): string {
  if (/(s|x|z|ch|sh)$/.test(w)) return `${w}es`
  if (/[^aeiou]y$/.test(w)) return `${w.slice(0, -1)}ies`
  return `${w}s`
}

/** The first letter of each word: "pdb" for PodDisruptionBudget. */
function initials(label: string): string {
  return words(label)
    .map((w) => w[0])
    .join("")
}
