import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { useState, type ReactNode } from "react"
import { setFakeUser } from "@/api/fake/server"
import type { User } from "@/api/types"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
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
 * Theme CR by name (stories); otherwise the user's pick or the default applies.
 */
export function AppProviders({ user, theme, children }: { user: User; theme?: string; children: ReactNode }) {
  // The fake backend authenticates by module state; a real one reads the session cookie.
  setFakeUser(user)
  const [client] = useState(makeQueryClient)
  return (
    <QueryClientProvider client={client}>
      <ThemeProvider name={theme}>
        <TooltipProvider delayDuration={300}>
          {children}
          <Toaster position="bottom-right" richColors />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}
