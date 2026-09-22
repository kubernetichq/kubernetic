// Profiles lay out the sidebar. They decide arrangement only: which Pages a
// user sees is still up to their AccessPolicies.

import type { Page, Profile, ProfileSpec } from "@/api/idp"
import type { User } from "@/api/types"
import { subjectsMatch } from "./access"

const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== ""

/** Problems with a Profile spec, as `field: message`. Empty when valid. */
export function validateProfile(spec: Partial<ProfileSpec> | undefined): string[] {
  if (!spec || typeof spec !== "object") return ["spec: Required value"]
  const errs: string[] = []
  if (!isText(spec.displayName)) errs.push("spec.displayName: Required value")
  if (spec.order !== undefined && !Number.isFinite(spec.order)) errs.push(`spec.order: Invalid value: ${JSON.stringify(spec.order)}: must be a number`)
  if (spec.explore !== undefined && typeof spec.explore !== "boolean") errs.push("spec.explore: Invalid value: must be a boolean")
  if (spec.default !== undefined && typeof spec.default !== "boolean") errs.push("spec.default: Invalid value: must be a boolean")
  if (spec.default === true && Array.isArray(spec.subjects) && spec.subjects.length) {
    errs.push("spec.subjects: Forbidden: the default Profile is for everyone no other Profile is for, so it can't name subjects")
  }
  if (spec.subjects !== undefined) {
    if (!Array.isArray(spec.subjects)) errs.push("spec.subjects: Invalid value: must be a list")
    else
      spec.subjects.forEach((s, i) => {
        if (s?.kind !== "Group" && s?.kind !== "User") errs.push(`spec.subjects[${i}].kind: Unsupported value: ${JSON.stringify(s?.kind)}: supported values: "Group", "User"`)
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

/**
 * The valid Profiles `user` is a subject of, in switcher order. A user no
 * Profile is for gets the default one alone (the first by `order`, if
 * several claim it).
 */
export function profilesFor<P extends Profile>(user: User | undefined, profiles: P[]): P[] {
  if (!user) return []
  const valid = profiles.filter((p) => {
    const errs = validateProfile(p.spec)
    if (errs.length) console.warn(`[profile] ignoring Profile "${p.metadata.name}": ${errs.join(", ")}`)
    return !errs.length
  })
  const mine = valid.filter((p) => !p.spec.default && (!p.spec.subjects?.length || subjectsMatch(p.spec.subjects, user))).sort(byOrder)
  if (mine.length) return mine
  const defaults = valid.filter((p) => p.spec.default).sort(byOrder)
  if (defaults.length > 1) console.warn(`[profile] several default Profiles (${defaults.map((p) => p.metadata.name).join(", ")}); using "${defaults[0].metadata.name}"`)
  return defaults.slice(0, 1)
}

export interface NavEntry {
  page: string
  title: string
  icon?: string
}

export interface NavSection {
  title: string
  items: NavEntry[]
}

/**
 * The sidebar's sections. With a Profile: its sections, keeping only the
 * Pages in `visible` and dropping sections left empty. Without one (no
 * Profile applies and there is no default): every visible Page, so none
 * becomes unreachable.
 */
export function navSections(profile: Profile | undefined, visible: Page[]): NavSection[] {
  const byName = new Map(visible.map((p) => [p.metadata.name, p]))
  if (profile) {
    return profile.spec.sections
      .map((s) => ({
        title: s.title,
        items: s.items.flatMap((it) => {
          const p = byName.get(it.page)
          return p ? [{ page: it.page, title: it.title || p.spec.title, icon: it.icon || p.spec.icon }] : []
        }),
      }))
      .filter((s) => s.items.length)
  }
  const items = visible.map((p) => ({ page: p.metadata.name, title: p.spec.title, icon: p.spec.icon }))
  return items.length ? [{ title: "Pages", items }] : []
}