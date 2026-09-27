import { useEffect, useState } from "react"
import { createBrowserRouter, createMemoryRouter, RouterProvider } from "react-router"
import { setFakeUser } from "@/api/fake/server"
import { PERSONAS } from "@/api/fake/seed/users"
import { routes } from "@/routes"
import { AppProviders } from "./providers"
import { SessionContext } from "./session"

/** How whoever hosts the app (the embedded demo's page) moves it: to a path, as a persona. */
export interface AppControl {
  navigate(path: string): void
  switchUser(username: string): void
}

/**
 * The whole app on the fake backend, with a persona switcher. `history="browser"`
 * puts every screen at a real URL (`pnpm dev:demo`); Storybook uses the default
 * memory router, starting at `initialPath`. Against the real backend it is
 * `StandaloneApp`. `control` is handed an `AppControl` once it's mounted.
 */

export function App({
  initialPath = "/",
  initialUser = "alex",
  theme,
  history = "memory",
  control,
}: {
  initialPath?: string
  initialUser?: string
  theme?: string
  history?: "memory" | "browser"
  control?: (c: AppControl) => void
}) {
  const [router] = useState(() => (history === "browser" ? createBrowserRouter(routes) : createMemoryRouter(routes, { initialEntries: [initialPath] })))
  const [username, setUsername] = useState(initialUser)
  useEffect(() => control?.({ navigate: (path) => void router.navigate(path), switchUser: setUsername }), [control, router])
  const user = PERSONAS.find((p) => p.username === username) ?? PERSONAS[0]
  // The fake backend authenticates by module state; the real one by its own credentials.
  setFakeUser(user)
  return (
    <SessionContext.Provider value={{ personas: PERSONAS, switchUser: setUsername }}>
      <AppProviders key={user.username} user={user} theme={theme}>
        <RouterProvider router={router} />
      </AppProviders>
    </SessionContext.Provider>
  )
}
