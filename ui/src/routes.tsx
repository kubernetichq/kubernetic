import { Navigate, type RouteObject } from "react-router"
import { DEFAULT_CLUSTER } from "@/api/idp"
import { useClusters } from "@/api/idpHooks"
import { NavHistoryRoot, TabOutlet } from "@/app/navHistory"
import { OnboardingGate } from "@/app/onboarding"
import { useScope } from "@/app/scope"
import { StartupGate } from "@/app/startupCheck"
import { AppShell } from "@/components/templates/AppShell"
import { paths } from "@/lib/routing"
import { CreatePage } from "@/pages/CreatePage"
import { ExploreGroupPage } from "@/pages/ExploreGroupPage"
import { ExplorePage } from "@/pages/ExplorePage"
import { NewClusterPage } from "@/pages/NewClusterPage"
import { NotFoundPage } from "@/pages/NotFoundPage"
import { PageObjectPage } from "@/pages/PageObjectPage"
import { PageTablePage } from "@/pages/PageTablePage"
import { PageViewPage } from "@/pages/PageViewPage"
import { ResourceDetailPage } from "@/pages/ResourceDetailPage"
import { ResourceListPage, ResourceListRedirect } from "@/pages/ResourceListPage"
import { StudioFormPage, StudioNewForm, StudioNewPage, StudioNewView, StudioPage, StudioViewPage } from "@/pages/StudioPage"
import { WelcomePage } from "@/pages/WelcomePage"

/** `/explore` names no cluster: the scope's when it is one, else the one to start from. */
function ExploreRedirect() {
  const { scope } = useScope()
  const { clusters, isPending } = useClusters()
  if (isPending) return null
  const picked = clusters.some((c) => c.metadata.name === scope.cluster)
  return <Navigate to={paths.explore(picked ? scope.cluster : DEFAULT_CLUSTER)} replace />
}

/**
 * The only hard-coded screens are generic: a Page renderer, a resource
 * list/detail for any type, a form runner, a cluster explorer and the Studio.
 * Everything else is a Page CR. Onboarding is the one exception: it
 * registers the hub's `Cluster`, which every Page's data needs first.
 */
export const routes: RouteObject[] = [
  {
    // Every screen has a URL; the root tracks history for the back/forward keys.
    element: <NavHistoryRoot />,
    children: [
      { path: "studio/:page", element: <StudioPage /> },
      { path: "studio/views/:view", element: <StudioViewPage /> },
      { path: "studio/new/page", element: <StudioNewPage /> },
      { path: "studio/new/view", element: <StudioNewView /> },
      { path: "studio/forms/:form", element: <StudioFormPage /> },
      { path: "studio/new/form", element: <StudioNewForm /> },
      { path: "welcome", element: <WelcomePage /> },
      {
        element: (
          <OnboardingGate>
            <StartupGate>
              <AppShell>
                <TabOutlet />
              </AppShell>
            </StartupGate>
          </OnboardingGate>
        ),
        children: [
          { index: true, element: <Navigate to="/p/home" replace /> },
          { path: "p/:page", element: <PageViewPage /> },
          { path: "p/:page/:widget", element: <PageTablePage /> },
          { path: "p/:page/:widget/:name", element: <PageObjectPage /> },
          { path: "r/:group/:version/:resource", element: <ResourceListPage /> },
          // A list's former path, its cluster a segment: bookmarks, tabs and history still lead there.
          { path: "r/:cluster/:group/:version/:resource", element: <ResourceListRedirect /> },
          { path: "r/:cluster/:group/:version/:resource/:namespace/:name", element: <ResourceDetailPage /> },
          { path: "create/:form", element: <CreatePage /> },
          { path: "clusters/new", element: <NewClusterPage /> },
          // What a builder's or an explorer's URL says with its end cut off.
          { path: "studio", element: <Navigate to={paths.page("studio")} replace /> },
          { path: "explore", element: <ExploreRedirect /> },
          { path: "explore/:cluster", element: <ExplorePage /> },
          { path: "explore/:cluster/:group", element: <ExploreGroupPage /> },
          { path: "*", element: <NotFoundPage /> },
        ],
      },
    ],
  },
]
