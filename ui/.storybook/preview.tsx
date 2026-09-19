import type { Decorator, Preview } from "@storybook/react-vite"
import { useEffect } from "react"
import { createMemoryRouter, RouterProvider } from "react-router"
import "../src/index.css"
import { configureFakeBackend, type FakeBackendConfig } from "../src/api/fake/server"
import { PERSONAS } from "../src/api/fake/seed/users"
import { AppProviders } from "../src/app/providers"

/** Runs each story against the fake backend, as the persona picked in the toolbar. */
const withProviders: Decorator = (Story, ctx) => {
  const backend = (ctx.parameters.fakeBackend ?? {}) as Partial<FakeBackendConfig>
  configureFakeBackend(backend)
  const username = (ctx.parameters.persona as string | undefined) ?? (ctx.globals.persona as string) ?? "alex"
  const user = PERSONAS.find((p) => p.username === username) ?? PERSONAS[0]
  const theme = ctx.globals.theme === "dark" ? "dark" : "light"
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark")
  }, [theme])
  // Full-app stories bring their own providers (and persona switcher).
  if (ctx.parameters.providers === false) return <Story />
  return (
    <AppProviders key={`${user.username}-${ctx.id}`} user={user}>
      <Story />
    </AppProviders>
  )
}

/**
 * Stories that read route params or render links get a memory router.
 * `parameters.route` is the URL, `parameters.routePath` the pattern the story is mounted at.
 * Set `parameters.router = false` for stories that bring their own router.
 */
const withRouter: Decorator = (Story, ctx) => {
  if (ctx.parameters.router === false) return <Story />
  const route = (ctx.parameters.route as string | undefined) ?? "/"
  const path = (ctx.parameters.routePath as string | undefined) ?? "*"
  const router = createMemoryRouter([{ path, element: <Story /> }, { path: "*", element: <Story /> }], { initialEntries: [route] })
  return <RouterProvider router={router} />
}

const preview: Preview = {
  decorators: [withRouter, withProviders],
  parameters: {
    layout: "padded",
    controls: { matchers: { color: /(background|color)$/i, date: /Date$/i } },
    options: {
      storySort: { order: ["Introduction", "App", "Pages", "Organisms", "Molecules", "Atoms"] },
    },
  },
  globalTypes: {
    persona: {
      description: "View the IDP as",
      toolbar: {
        title: "Persona",
        icon: "user",
        items: PERSONAS.map((p) => ({ value: p.username, title: `${p.displayName} (${p.groups[0]})` })),
        dynamicTitle: true,
      },
    },
    theme: {
      description: "Color theme",
      toolbar: {
        title: "Theme",
        icon: "mirror",
        items: [
          { value: "light", title: "Light" },
          { value: "dark", title: "Dark" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { persona: "alex", theme: "light" },
}

export default preview
