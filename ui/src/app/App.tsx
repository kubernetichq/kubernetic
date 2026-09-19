import { useState } from "react"
import { createMemoryRouter, RouterProvider } from "react-router"
import { PERSONAS } from "@/api/fake/seed/users"
import { routes } from "@/routes"
import { AppProviders } from "./providers"
import { SessionContext } from "./session"

/**
 * The whole app. Uses a memory router so it runs inside Storybook; the
 * production entry point would use `createBrowserRouter(routes)` instead.
 */
export function App({ initialPath = "/", initialUser = "alex", theme }: { initialPath?: string; initialUser?: string; theme?: string }) {
  const [router] = useState(() => createMemoryRouter(routes, { initialEntries: [initialPath] }))
  const [username, setUsername] = useState(initialUser)
  const user = PERSONAS.find((p) => p.username === username) ?? PERSONAS[0]
  return (
    <SessionContext.Provider value={{ personas: PERSONAS, switchUser: setUsername }}>
      <AppProviders key={user.username} user={user} theme={theme}>
        <RouterProvider router={router} />
      </AppProviders>
    </SessionContext.Provider>
  )
}
