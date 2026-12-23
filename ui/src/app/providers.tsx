import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { useCallback, useEffect, useState, type ReactNode } from "react"
import type { User } from "@/api/types"
import { connectWatches } from "@/api/watch"
import { shareCache } from "@/api/windowCache"
import type { HandedOver } from "@/api/windowHandover"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ProfileProvider } from "./profile"
import { ScopeProvider, type Scope } from "./scope"
import { TimeRangeProvider } from "./timeRange"
import { ClusterChanges } from "./clusterChanges"
import { SignInProvider } from "./signIn"
import { TerminalsProvider } from "./terminals"
import { ThemeProvider } from "./theme"

export function makeQueryClient(handed: HandedOver["queries"] = []) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: 1, staleTime: 2_000, refetchOnWindowFocus: false },
    },
  })
  for (const q of handed) client.setQueryData(q.key, q.data, { updatedAt: q.at })
  return client
}

/**
 * App-wide providers. The query cache is per user: remount with `key={user.username}`
 * when the signed-in user changes so nothing leaks between sessions. `theme` pins a
 * Theme CR by name (stories); otherwise the user's pick or the default applies. `profile`
 * pins the sidebar's Profile the same way. `scope` starts the top bar's cluster and
 * namespace there instead of where this browser left them.
 */
export function AppProviders({
  user,
  theme,
  profile,
  scope,
  timeRange,
  handed,
  children,
}: {
  user: User
  theme?: string
  profile?: string
  scope?: Partial<Scope>
  /** A `TIME_RANGES` key to start the time range at, instead of where this browser left it. */
  timeRange?: string
  /** What the cache starts with: the answers of the window this one was torn off. */
  handed?: HandedOver["queries"]
  children: ReactNode
}) {
  const [client] = useState(() => makeQueryClient(handed))
  // Lists and objects on screen are watched; their watches end with the cache.
  useEffect(() => connectWatches(client), [client])
  // The desktop app's other windows copy what this one has, rather than list it again.
  useEffect(() => shareCache(client), [client])
  // Signed in to a cluster again: fetch what its expired login failed.
  const refetch = useCallback(() => client.invalidateQueries(), [client])
  return (
    <QueryClientProvider client={client}>
      <SignInProvider onSignedIn={refetch}>
        <ThemeProvider name={theme}>
          <ProfileProvider user={user} name={profile}>
            <ScopeProvider initial={scope}>
              <TimeRangeProvider initial={timeRange}>
                <TerminalsProvider>
                  <TooltipProvider delayDuration={300}>
                    <ClusterChanges />
                    {children}
                    <Toaster position="bottom-right" />
                  </TooltipProvider>
                </TerminalsProvider>
              </TimeRangeProvider>
            </ScopeProvider>
          </ProfileProvider>
        </ThemeProvider>
      </SignInProvider>
    </QueryClientProvider>
  )
}
