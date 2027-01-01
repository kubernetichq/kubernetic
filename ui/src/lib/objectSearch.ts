/** How many objects of a type ⌘/ shows; the rest are in the type's list. */
export const OBJECT_LIMIT = 5
/** What is typed before anything is listed: fewer letters would match nearly everything. */
export const MIN_QUERY = 3

interface Named {
  metadata: { name: string; namespace?: string }
  $cluster?: string
}

/**
 * What a controller adds to its name for a pod's: a ReplicaSet's hash and a
 * random end (`-7d9f8c6b5-x2k4p`, in the letters Kubernetes draws from: no
 * vowels, so a word is none), a CronJob's time and one, a StatefulSet's number.
 */
const GENERATED = /^(-([bcdfghjklmnpqrstvwxz2456789]{5,10}|\d+)){1,2}$/

/**
 * How well a name matches: itself (5), its beginning (4), the name what was
 * typed is generated from (3: a pod's, pasted whole, finds its Deployment), a part
 * of it that begins so (2), each word typed somewhere in it (1), or not (0).
 */
export function nameMatch(name: string, query: string): number {
  const q = query.trim().toLowerCase()
  if (!q) return 0
  if (name === q) return 5
  if (name.startsWith(q)) return 4
  if (q.startsWith(name) && GENERATED.test(q.slice(name.length))) return 3
  if (name.split(/[-.]/).some((part) => part.startsWith(q))) return 2
  return q.split(/\s+/).every((w) => name.includes(w)) ? 1 : 0
}

/** Those whose name matches, the best first. */
export function matchObjects<T extends Named>(objects: T[], query: string): T[] {
  const hits = objects.flatMap((o) => {
    const level = nameMatch(o.metadata.name, query)
    return level ? [{ o, level }] : []
  })
  hits.sort((a, b) => {
    const [x, y] = [a.o.metadata.name, b.o.metadata.name]
    // What a pasted name is made from: the longest is the nearest. Else the shortest is.
    const near = a.level === 3 ? y.length - x.length : x.length - y.length
    return b.level - a.level || near || x.localeCompare(y) || (a.o.$cluster ?? "").localeCompare(b.o.$cluster ?? "") || (a.o.metadata.namespace ?? "").localeCompare(b.o.metadata.namespace ?? "")
  })
  return hits.map((h) => h.o)
}
