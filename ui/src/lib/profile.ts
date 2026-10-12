// Profiles lay out the sidebar. They decide arrangement only: which Pages a
// user sees is still up to their AccessPolicies.

import type { Page, Profile, ProfileSpec, ProfileSubject } from "@/api/idp"
import type { User } from "@/api/types"
import { subjectsMatch } from "./access"
import { isLink } from "./favorites"
import { arrangedSections, type SidebarLayout } from "./sidebarLayout"

const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== ""

/** Problems with a Profile spec, as `field: message`. Empty when valid. */
export function validateProfile(spec: Partial<ProfileSpec> | undefined): string[] {
  if (!spec || typeof spec !== "object") return ["spec: Required value"]
  const errs: string[] = []
  if (!isText(spec.displayName)) errs.push("spec.displayName: Required value")
  if (spec.order !== undefined && !Number.isFinite(spec.order)) errs.push(`spec.order: Invalid value: ${JSON.stringify(spec.order)}: must be a number`)
  if (spec.explore !== undefined && typeof spec.explore !== "boolean") errs.push("spec.explore: Invalid value: must be a boolean")
  if (spec.default !== undefined && typeof spec.default !== "boolean") errs.push("spec.default: Invalid value: must be a boolean")
  if (spec.subjects !== undefined) {
    if (!Array.isArray(spec.subjects)) errs.push("spec.subjects: Invalid value: must be a list")
    else
      spec.subjects.forEach((s, i) => {
        if (s?.kind !== "Group" && s?.kind !== "User" && s?.kind !== "AccessPolicy")
          errs.push(`spec.subjects[${i}].kind: Unsupported value: ${JSON.stringify(s?.kind)}: supported values: "AccessPolicy", "Group", "User"`)
        if (!isText(s?.name)) errs.push(`spec.subjects[${i}].name: Required value`)
      })
  }
  if (!Array.isArray(spec.sections)) errs.push("spec.sections: Required value")
  else
    spec.sections.forEach((sec, i) => {
      if (!isText(sec?.title)) errs.push(`spec.sections[${i}].title: Required value`)
      if (!Array.isArray(sec?.items)) errs.push(`spec.sections[${i}].items: Required value`)
      else
        sec.items.forEach((it, j) => {
          if (!isText(it?.page)) errs.push(`spec.sections[${i}].items[${j}].page: Required value`)
        })
    })
  return errs
}

const byOrder = (a: Profile, b: Profile) => (a.spec.order ?? Infinity) - (b.spec.order ?? Infinity) || a.spec.displayName.localeCompare(b.spec.displayName)

/** Whether a Profile's subjects include `user`, directly, by group, or through one of `policies` (the AccessPolicies they are a subject of). */
export function profileSubjectsMatch(subjects: ProfileSubject[], user: User, policies: string[] = []): boolean {
  return subjects.some((s) => (s.kind === "AccessPolicy" ? policies.includes(s.name) : subjectsMatch([s], user)))
}

/**
 * The valid Profiles `user` is a subject of, in switcher order. `policies`
 * names the AccessPolicies they are a subject of, for Profiles that follow
 * one. A user no Profile is for falls back to the default one (the first by
 * `order`, if several claim it), whoever its own subjects are. With `all`
 * (while the hub has no AccessPolicies, so nobody is set up yet), every valid
 * Profile.
 */
export function profilesFor<P extends Profile>(user: User | undefined, profiles: P[], opts: { all?: boolean; policies?: string[] } = {}): P[] {
  if (!user) return []
  const valid = profiles.filter((p) => {
    const errs = validateProfile(p.spec)
    if (errs.length) console.warn(`[profile] ignoring Profile "${p.metadata.name}": ${errs.join(", ")}`)
    return !errs.length
  })
  if (opts.all) return valid.sort(byOrder)
  const mine = valid.filter((p) => !p.spec.subjects?.length || profileSubjectsMatch(p.spec.subjects, user, opts.policies)).sort(byOrder)
  if (mine.length) return mine
  const defaults = valid.filter((p) => p.spec.default).sort(byOrder)
  if (defaults.length > 1) console.warn(`[profile] several default Profiles (${defaults.map((p) => p.metadata.name).join(", ")}); using "${defaults[0].metadata.name}"`)
  return defaults.slice(0, 1)
}

export interface NavEntry {
  /** A Page's name, or the path of a starred screen that isn't one (`lib/favorites`). */
  page: string
  title: string
  description?: string
  icon?: string
}

export interface NavSection {
  title: string
  /** It is the viewer's own, not the Profile's. */
  added?: boolean
  items: NavEntry[]
}

/**
 * The sidebar's sections. With a Profile: its sections, as the viewer
 * arranged them (`layout`), keeping only the Pages in `visible` and dropping
 * sections left empty (unless `keepEmpty`); a screen they starred that isn't
 * a Page is as they starred it. Without one (no Profile applies
 * and there is no default): every visible Page, so none becomes unreachable.
 */
export function navSections(profile: Profile | undefined, visible: Page[], layout?: SidebarLayout, keepEmpty = false): NavSection[] {
  const byName = new Map(visible.map((p) => [p.metadata.name, p]))
  if (profile) {
    return arrangedSections(profile, layout)
      .map((s) => ({
        title: s.title,
        added: s.added,
        items: s.pages.flatMap((page) => {
          if (isLink(page)) {
            const link = layout?.links?.[page]
            return link ? [{ page, title: link.title, icon: link.icon }] : []
          }
          const p = byName.get(page)
          return p ? [{ page, title: p.spec.title, description: p.spec.description, icon: p.spec.icon }] : []
        }),
      }))
      .filter((s) => keepEmpty || s.items.length)
  }
  const items = visible.map((p) => ({ page: p.metadata.name, title: p.spec.title, description: p.spec.description, icon: p.spec.icon }))
  return items.length ? [{ title: "Pages", items }] : []
}
