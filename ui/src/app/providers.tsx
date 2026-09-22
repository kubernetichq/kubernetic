import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { useState, type ReactNode } from "react"
import { setFakeUser } from "@/api/fake/server"
import type { User } from "@/api/types"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ProfileProvider } from "./profile"
import { TerminalsProvider } from "./terminals"
import { ThemeProvider } from "./theme"

export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: 1, staleTime: 2_000, refetchOnWindowFocus: false },
    },
  })
}

/**
 * App-wide providers. The query cache is per user: remount with `key={user.username}`
 * when the signed-in user changes so nothing leaks between sessions. `theme` pins a
 * Theme CR by name (stories); otherwise the user's pick or the default applies. `profile`
 * pins the sidebar's Profile the same way.
 */
export function AppProviders({ user, theme, profile, children }: { user: User; theme?: string; profile?: string; children: ReactNode }) {
  // The fake backend authenticates by module state; a real one reads the session cookie.
  setFakeUser(user)
  const [client] = useState(makeQueryClient)
  return (
    <QueryClientProvider client={client}>
      <ThemeProvider name={theme}>
        <ProfileProvider user={user} name={profile}>
          <TerminalsProvider>
            <TooltipProvider delayDuration={300}>
              {children}
              <Toaster position="bottom-right" />
            </TooltipProvider>
          </TerminalsProvider>
        </ProfileProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}
