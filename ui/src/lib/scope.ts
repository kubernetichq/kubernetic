import { splitNamespaces } from "./names"

/**
 * The cluster and namespace every screen is looked at through, picked in the
 * top bar. `cluster` is a name or `*` (all); `namespace` is a name, several
 * (`a|b`) or empty (all).
 */
export interface Scope {
  cluster: string
  namespace: string
}

export function isScope(v: unknown): v is Scope {
  const s = v as Partial<Scope> | null | undefined
  return !!s && typeof s.cluster === "string" && !!s.cluster && typeof s.namespace === "string"
}

/** A namespace value in short: the first and how many more, or `all`. */
export function namespaceLabel(namespace: string, all: string): string {
  const names = splitNamespaces(namespace)
  return names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0] || all
}
