import { useState } from "react"
import { createBrowserRouter, createMemoryRouter, RouterProvider } from "react-router"
import { setFakeUser } from "@/api/fake/server"
import { PERSONAS } from "@/api/fake/seed/users"
import { routes } from "@/routes"
import { AppProviders } from "./providers"
import { SessionContext } from "./session"

/**
 * The whole app on the fake backend, with a persona switcher. `history="browser"`
 * puts every screen at a real URL (`pnpm dev:demo`); Storybook uses the default
 * memory router, starting at `initialPath`. Against the real backend it is
 * `StandaloneApp`.
 */
export function App({
  initialPath = "/",
  initialUser = "alex",
  theme,
  history = "memory",
}: {
  initialPath?: string
  initialUser?: string
  theme?: string
  history?: "memory" | "browser"
}) {
  const [router] = useState(() => (history === "browser" ? createBrowserRouter(routes) : createMemoryRouter(routes, { initialEntries: [initialPath] })))
  const [username, setUsername] = useState(initialUser)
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
