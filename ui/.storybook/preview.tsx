import type { Decorator, Preview } from "@storybook/react-vite"
import { useEffect } from "react"
import { createMemoryRouter, RouterProvider } from "react-router"
import "../src/index.css"
import { setBackend } from "../src/api/client"
import { configureFakeBackend, fakeServer, setFakeUser, type FakeBackendConfig } from "../src/api/fake/server"
import { themes } from "storybook/theming"
import { parseAllDocuments } from "yaml"
import themesYaml from "../src/seed/themes.yaml?raw"
import { PERSONAS } from "../src/api/fake/seed/users"
import type { Theme } from "../src/api/idp"
import { NavHistoryRoot } from "../src/app/navHistory"
import { AppProviders } from "../src/app/providers"

setBackend(fakeServer)

const SEED_THEMES = parseAllDocuments(themesYaml).map((d) => d.toJS() as Theme)

/** Runs each story against the fake backend, as the persona picked in the toolbar. */
const withProviders: Decorator = (Story, ctx) => {
  const backend = (ctx.parameters.fakeBackend ?? {}) as Partial<FakeBackendConfig>
  configureFakeBackend(backend)
  const username = (ctx.parameters.persona as string | undefined) ?? (ctx.globals.persona as string) ?? "alex"
  const user = PERSONAS.find((p) => p.username === username) ?? PERSONAS[0]
  setFakeUser(user)
  const theme = ctx.globals.theme === "light" ? "light" : "dark"
  // A Theme CR to pin; unset follows the default Theme (or the user's pick).
  const idpTheme = (ctx.parameters.idpTheme as string | undefined) ?? ((ctx.globals.idpTheme as string) || undefined)
  // A Profile CR to pin; unset follows the user's pick, else their default Profile, else their first.
  const profile = ctx.parameters.profile as string | undefined
  // The top bar's cluster and namespace. Stories start from all, never from what another story picked.
  const scope = (ctx.parameters.scope ?? {}) as { cluster?: string; namespace?: string }
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark")
  }, [theme])
  // Full-app stories bring their own providers (and persona switcher).
  if (ctx.parameters.providers === false) return <Story />
  return (
    <AppProviders key={`${user.username}-${ctx.id}-${idpTheme}`} user={user} theme={idpTheme} profile={profile} scope={scope}>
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
  const router = createMemoryRouter(
    [{ element: <NavHistoryRoot />, children: [{ path, element: <Story /> }, { path: "*", element: <Story /> }] }],
    { initialEntries: [route] },
  )
  return <RouterProvider router={router} />
}

const preview: Preview = {
  decorators: [withRouter, withProviders],
  parameters: {
    layout: "padded",
    docs: { theme: themes.dark },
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
    idpTheme: {
      description: "Theme CR (portal.kubernetic.com) to apply",
      toolbar: {
        title: "Palette",
        icon: "paintbrush",
        items: [{ value: "", title: "Default Theme" }, ...SEED_THEMES.map((t) => ({ value: t.metadata.name, title: t.spec.displayName }))],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { persona: "alex", theme: "dark", idpTheme: "" },
}

export default preview
