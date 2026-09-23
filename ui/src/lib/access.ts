import type { AccessPolicy, AccessRule, Subject, Verb } from "@/api/idp"
import type { User } from "@/api/types"

/** What the current user may do: the rules of every AccessPolicy they are a subject of. */
export interface EffectiveAccess {
  user: User
  policies: string[]
  rules: AccessRule[]
  pages: string[]
  studio: boolean
  /**
   * The hub has no AccessPolicies yet: nothing is hidden (every page, the
   * Studio, every action) and every Profile is offered. Kubernetes RBAC still
   * answers every request, so this grants nothing.
   */
  unconfigured?: boolean
}

/** What a user may do while the hub has no AccessPolicies: nothing hidden, RBAC alone answers. */
export function unconfiguredAccess(user: User): EffectiveAccess {
  return { user, policies: [], rules: [{ clusters: ["*"], apiGroups: ["*"], resources: ["*"], verbs: ["*"] }], pages: ["*"], studio: true, unconfigured: true }
}

export interface AccessTarget {
  cluster: string
  group: string
  resource: string
  /** Undefined for "any namespace" (e.g. listing across namespaces) and for cluster-scoped resources. */
  namespace?: string
  namespaced?: boolean
}

export function glob(pattern: string, value: string): boolean {
  if (pattern === "*") return true
  if (!pattern.includes("*")) return pattern === value
  const re = new RegExp(`^${pattern.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`)
  return re.test(value)
}

function anyGlob(patterns: string[] | undefined, value: string): boolean {
  return !!patterns?.some((p) => glob(p, value))
}

export function subjectsMatch(subjects: Subject[], user: User): boolean {
  return subjects.some((s) =>
    s.kind === "User" ? s.name === user.username : user.groups.includes(s.name),
  )
}

export function effectiveAccess(user: User, policies: AccessPolicy[]): EffectiveAccess {
  const mine = policies.filter((p) => subjectsMatch(p.spec.subjects, user))
  return {
    user,
    policies: mine.map((p) => p.metadata.name),
    rules: mine.flatMap((p) => p.spec.rules),
    pages: mine.flatMap((p) => p.spec.ui?.pages ?? []),
    studio: mine.some((p) => p.spec.ui?.studio),
  }
}

function ruleAllows(rule: AccessRule, verb: Verb, t: AccessTarget): boolean {
  if (!rule.verbs.includes("*") && !rule.verbs.includes(verb)) return false
  if (!anyGlob(rule.apiGroups, t.group)) return false
  if (!anyGlob(rule.resources, t.resource)) return false
  if (!anyGlob(rule.clusters, t.cluster)) return false
  if (rule.namespaces) {
    if (t.namespaced === false) return false
    // "Any namespace" is allowed when the rule grants at least one; the server filters items.
    if (t.namespace !== undefined && !anyGlob(rule.namespaces, t.namespace)) return false
  }
  return true
}

export function can(access: EffectiveAccess | undefined, verb: Verb, target: AccessTarget): boolean {
  return !!access?.rules.some((r) => ruleAllows(r, verb, target))
}

/**
 * Whether `verb` is allowed on the type in at least one cluster and namespace.
 * For offering "New" before the user has picked where the object goes; the
 * server still checks the actual placement.
 */
export function canSomewhere(access: EffectiveAccess | undefined, verb: Verb, t: { group: string; resource: string }): boolean {
  return !!access?.rules.some((r) => (r.verbs.includes("*") || r.verbs.includes(verb)) && anyGlob(r.apiGroups, t.group) && anyGlob(r.resources, t.resource))
}

export function canSeePage(access: EffectiveAccess | undefined, page: string): boolean {
  return anyGlob(access?.pages, page)
}
