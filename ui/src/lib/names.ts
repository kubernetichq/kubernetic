/** A namespace's name: an RFC 1123 label. */
const NAMESPACE_NAME = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/

/** Whether what is typed can name a namespace, for pickers that take one unlisted. */
export function isNamespaceName(name: string): boolean {
  return NAMESPACE_NAME.test(name)
}

/**
 * Several namespaces are one value, `a|b`, wherever one is (the scope, a
 * list's query, a URL's `?namespace=`): no name holds a `|`, and PromQL's
 * `namespace=~"{{scope.namespace}}"` reads it as either. Lists fan out over
 * it (`useResourceList`).
 */
const SEPARATOR = "|"

/** The namespaces a value names, sorted; none for all of them. */
export function splitNamespaces(namespace: string | undefined): string[] {
  return [...new Set((namespace ?? "").split(SEPARATOR).filter(Boolean))].sort()
}

/** The value naming these namespaces; empty for all of them. */
export function joinNamespaces(namespaces: string[]): string {
  return splitNamespaces(namespaces.join(SEPARATOR)).join(SEPARATOR)
}

/** The one namespace a value names, else undefined (all, or several). */
export function singleNamespace(namespace: string | undefined): string | undefined {
  const ns = splitNamespaces(namespace)
  return ns.length === 1 ? ns[0] : undefined
}
