import { createContext, useContext, useMemo, useState, type ReactNode } from "react"
import { useAccess } from "@/api/hooks"
import type { Profile } from "@/api/idp"
import { useProfiles } from "@/api/idpHooks"
import type { ClusterObject, User } from "@/api/types"
import { profilesFor } from "@/lib/profile"
import { useSidebarLayout, useSidebarLocked, type SidebarLayout } from "@/lib/sidebarLayout"

const storageKey = (username: string) => `idp.profile.${username}`

function stored(username: string): string | null {
  try {
    return localStorage.getItem(storageKey(username))
  } catch {
    return null
  }
}

function store(username: string, name: string) {
  try {
    localStorage.setItem(storageKey(username), name)
  } catch {
    // Storage unavailable: the pick lasts for this session only.
  }
}

export interface ProfileState {
  /** The Profiles the user is a subject of, in switcher order. */
  profiles: ClusterObject<Profile>[]
  /** The Profile laying out the sidebar; undefined when none applies and there is no default. */
  active?: ClusterObject<Profile>
  /** What the user changed of the active Profile's sidebar, in this browser; undefined: nothing. */
  layout?: SidebarLayout
  /** The user locked their sidebar, in this browser: it isn't arranged until they unlock it. */
  locked: boolean
  isPending: boolean
  select: (name: string) => void
  /** Remembers the user's own arrangement of the active Profile; undefined resets it to the Profile's. */
  arrange: (layout: SidebarLayout | undefined) => void
  lock: (locked: boolean) => void
}

const ProfileContext = createContext<ProfileState>({ profiles: [], locked: false, isPending: false, select: () => {}, arrange: () => {}, lock: () => {} })

export function useProfileState() {
  return useContext(ProfileContext)
}

/**
 * Picks the Profile that lays out the sidebar: the one the user last chose in
 * this browser, if they still have it, else the default one if they have it,
 * else the first. `name` pins one (stories).
 */
export function ProfileProvider({ user, name, children }: { user: User; name?: string; children: ReactNode }) {
  const q = useProfiles()
  const access = useAccess()
  const unconfigured = !!access?.unconfigured
  const policies = access?.policies
  const [picked, setPicked] = useState<string | null>(() => name ?? stored(user.username))
  const profiles = useMemo(() => profilesFor(user, q.profiles, { all: unconfigured, policies }), [user, q.profiles, unconfigured, policies])
  const active = profiles.find((p) => p.metadata.name === picked) ?? profiles.find((p) => p.spec.default) ?? profiles[0]
  const [layout, arrange] = useSidebarLayout(user.username, active?.metadata.name)
  const [locked, lock] = useSidebarLocked(user.username)

  const state = useMemo<ProfileState>(
    () => ({
      profiles,
      active,
      layout,
      arrange,
      locked,
      lock,
      // A 403 on the list leaves the user without Profiles, not waiting for them.
      isPending: q.isPending && !q.isError,
      select: (n) => {
        setPicked(n)
        store(user.username, n)
      },
    }),
    [profiles, active, layout, arrange, locked, lock, q.isPending, q.isError, user.username],
  )

  return <ProfileContext.Provider value={state}>{children}</ProfileContext.Provider>
}
