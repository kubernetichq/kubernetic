import { useCallback, useEffect, useState } from "react"
import { createBrowserRouter, RouterProvider } from "react-router"
import { api, setBackend } from "@/api/client"
import { fetchConfig, httpBackend, signOut, type BackendConfig } from "@/api/http"
import { HUB_CLUSTER, IDP_GROUP, IDP_VERSION, setAppVersion, setCreateKinds, setHubCluster } from "@/api/idp"
import { ApiError, type User } from "@/api/types"
import { keepConfig } from "@/api/windowCache"
import type { HandedOver } from "@/api/windowHandover"
import { ErrorState } from "@/components/molecules/ErrorState"
import { drawsWindowBar, sayPainted } from "@/lib/desktopWindow"
import { restoreTabLocation } from "@/lib/tabs"
import { routes } from "@/routes"
import { AppProviders } from "./providers"
import { SignInProvider } from "./signIn"

type Boot = { status: "loading" } | { status: "ready"; user: User } | { status: "error"; error: unknown }

function configure(c: BackendConfig) {
  setHubCluster(c.hub, c.auth === "kubeconfig" ? { defaultCluster: c.defaultCluster, store: c.store } : undefined)
  setCreateKinds(c.createKinds ?? [])
  setAppVersion(c.version)
  if (c.auth === "oidc") setBackend({ ...httpBackend, signOut })
  keepConfig(c)
}

/** Whether the hub serves the IDP's own types, which `kubernetic install` puts there. */
async function installed(): Promise<boolean> {
  try {
    await api.list({ cluster: HUB_CLUSTER, group: IDP_GROUP, version: IDP_VERSION, resource: "pages" })
    return true
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return false
    throw err
  }
}

/**
 * The app against the real backend: it learns the hub's name and who the user
 * is from the backend before anything renders. No personas: the user is
 * whoever the backend's credentials say they are. A window torn off another
 * has all that from it (`handed`), and renders at once.
 */
export function StandaloneApp({ handed }: { handed?: HandedOver }) {
  const [boot, setBoot] = useState<Boot>(() => {
    if (!handed) return { status: "loading" }
    configure(handed.config)
    return { status: "ready", user: handed.user }
  })
  const [router] = useState(() => {
    // The desktop app opens on the tab it was last on.
    if (drawsWindowBar()) restoreTabLocation()
    return createBrowserRouter(routes)
  })
  // Bumped to boot again, once the user has signed in to the hub.
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => {
    setBoot({ status: "loading" })
    setAttempt((n) => n + 1)
  }, [])

  useEffect(() => {
    if (handed && !attempt) return
    fetchConfig()
      .then((c) => {
        configure(c)
        return api.whoami()
      })
      .then(async ({ user }) => {
        if (!(await installed())) {
          throw new ApiError(404, "NotFound", `The portal is not installed on the hub cluster ${HUB_CLUSTER}: run \`kubernetic install\` (or \`make install-hub\`), then reload.`)
        }
        setBoot({ status: "ready", user })
      })
      .catch((error) => setBoot({ status: "error", error }))
  }, [handed, attempt])

  // A window torn off is shown once there is something to see.
  useEffect(() => {
    if (boot.status !== "loading") sayPainted()
  }, [boot.status])

  if (boot.status === "loading") return <div className="flex h-(--screen-svh) items-center justify-center text-sm text-muted-foreground">Connecting…</div>
  if (boot.status === "error")
    return (
      <SignInProvider onSignedIn={retry}>
        <ErrorState className="h-(--screen-svh) justify-center" error={boot.error} />
      </SignInProvider>
    )
  return (
    <AppProviders key={boot.user.username} user={boot.user} handed={handed?.queries}>
      <RouterProvider router={router} />
    </AppProviders>
  )
}
