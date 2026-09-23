// Pages and widgets can depend on resource types, so the screens for a tool
// only show where the tool is installed. A type counts as installed when at
// least one cluster of the fleet serves it.

import type { TypeRequirement } from "@/api/idp"

/** kubectl's name for a type: `applications.argoproj.io`, `pods` for the core group. */
export const typeName = (t: TypeRequirement) => (t.group ? `${t.resource}.${t.group}` : t.resource)

/** The inverse of `typeName`; undefined for an empty name. */
export function parseTypeName(name: string): TypeRequirement | undefined {
  const [resource, ...group] = name.trim().split(".")
  return resource ? { resource, group: group.join(".") } : undefined
}

/** The types the fleet serves, as `typeName`s. */
export interface ServedTypes {
  names: Set<string>
  /** Every cluster has answered or failed. Until then, a type missing so far may still turn up. */
  settled: boolean
}

/** The types in `requires` that no cluster serves (so far). */
export function unmetRequirements(requires: TypeRequirement[] | undefined, served: ServedTypes): TypeRequirement[] {
  return (requires ?? []).filter((t) => !served.names.has(typeName(t)))
}
