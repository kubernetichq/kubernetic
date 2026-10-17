/** A namespace's name: an RFC 1123 label. */
const NAMESPACE_NAME = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/

/** Whether what is typed can name a namespace, for pickers that take one unlisted. */
export function isNamespaceName(name: string): boolean {
  return NAMESPACE_NAME.test(name)
}
