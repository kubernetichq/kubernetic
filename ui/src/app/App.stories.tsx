import type { Meta, StoryObj } from "@storybook/react-vite"
import { App } from "./App"

/**
 * The whole IDP against the fake fleet. Switch persona from the user menu in
 * the sidebar footer; navigation, pages and actions follow the AccessPolicies.
 */
const meta = {
  title: "App",
  component: App,
  parameters: { layout: "fullscreen", router: false, providers: false },
  args: { initialPath: "/p/home", initialUser: "alex" },
  argTypes: { initialUser: { control: "select", options: ["alex", "sam", "jordan"] } },
} satisfies Meta<typeof App>
export default meta
type Story = StoryObj<typeof meta>

export const Overview: Story = {}
export const Workloads: Story = { args: { initialPath: "/p/workloads" } }
export const ArgoCD: Story = { args: { initialPath: "/p/argocd" } }
export const Nodes: Story = { args: { initialPath: "/p/nodes" } }
export const SelfService: Story = { args: { initialPath: "/p/self-service" } }
export const Studio: Story = { args: { initialPath: "/p/studio" } }
export const StudioBuilder: Story = { name: "Studio › Page builder", args: { initialPath: "/studio/workloads" } }
export const StudioViewBuilder: Story = { name: "Studio › View builder", args: { initialPath: "/studio/views/deployments" } }
export const AllPods: Story = { name: "Explore › Pods in all clusters", args: { initialPath: "/r/core/v1/pods?cluster=*" } }
export const ArgoApplicationsCRD: Story = { name: "Explore › Argo CD Applications (CRD)", args: { initialPath: "/r/argoproj.io/v1alpha1/applications?cluster=mgmt-eu-west" } }
export const GrafanaFoldersNoView: Story = { name: "Explore › CRD without a view", args: { initialPath: "/r/grafana.integreatly.org/v1beta1/grafanafolders?cluster=*" } }
export const DeploymentDetail: Story = { name: "Detail › Crash-looping deployment", args: { initialPath: "/r/staging-eu-west-1/apps/v1/deployments/payments/payments-worker" } }
export const ArgoAppDetail: Story = { name: "Detail › Argo CD app (follows into cluster)", args: { initialPath: "/r/mgmt-eu-west/argoproj.io/v1alpha1/applications/argocd/payments-staging" } }
export const PageCRDetail: Story = { name: "Detail › A Page is a CR too", args: { initialPath: "/r/mgmt-eu-west/portal.kubernetic.com/v1alpha1/pages/_/payments" } }
export const CreateWebService: Story = { name: "Create › Web service", args: { initialPath: "/create/web-service" } }
export const ExploreHub: Story = { name: "Explore › Hub cluster API", args: { initialPath: "/explore/mgmt-eu-west" } }
export const ExploreUnreachable: Story = { name: "Explore › Unreachable cluster", args: { initialPath: "/explore/edge-ap-south-1" }, parameters: { fakeBackend: { unreachable: ["edge-ap-south-1"] } } }

export const AsDeveloper: Story = { name: "Persona › Sam (team-payments)", args: { initialUser: "sam", initialPath: "/p/payments" } }
export const DeveloperOnArgoCD: Story = { name: "Persona › Sam on Argo CD (create and edit, no delete)", args: { initialUser: "sam", initialPath: "/p/argocd" } }
export const DeveloperForbiddenPage: Story = { name: "Persona › Sam opens a page not shared", args: { initialUser: "sam", initialPath: "/p/nodes" } }
export const DeveloperCreatesInProd: Story = { name: "Persona › Sam tries prod (denied)", args: { initialUser: "sam", initialPath: "/create/web-service?cluster=prod-eu-west-1&namespace=payments&name=ledger-api&image=ghcr.io/acme/ledger-api:0.1.0" } }
export const AsOnCall: Story = { name: "Persona › Jordan (sre-oncall)", args: { initialUser: "jordan", initialPath: "/p/workloads" } }
export const OnCallInStudio: Story = { name: "Persona › Jordan in the Studio (denied)", args: { initialUser: "jordan", initialPath: "/studio/home" } }
export const NotFound: Story = { args: { initialPath: "/nowhere" } }

export const ThemeDefaultLight: Story = { name: "Theme › Default, light mode", args: { initialPath: "/create/web-service" }, globals: { theme: "light" } }
export const ThemeCustom: Story = { name: "Theme › Custom brand colors (acme)", args: { initialPath: "/create/web-service", theme: "acme" } }
export const ThemeCustomLight: Story = { name: "Theme › Custom brand colors, light", args: { initialPath: "/create/web-service", theme: "acme" }, globals: { theme: "light" } }
export const ThemeMonochrome: Story = { name: "Theme › Monochrome preset", args: { initialPath: "/create/web-service", theme: "monochrome" } }
export const ThemeCR: Story = { name: "Detail › A Theme is a CR too", args: { initialPath: "/r/mgmt-eu-west/portal.kubernetic.com/v1alpha1/themes/_/acme" } }

// On a phone: the sidebar is a sheet, headers wrap their actions, the Studio stacks its panes.
const phone = { viewport: { value: "mobile2", isRotated: false } }
export const PhoneOverview: Story = { name: "Phone › Overview", args: { initialPath: "/p/home" }, globals: phone }
export const PhonePodDetail: Story = { name: "Phone › Pod detail", args: { initialPath: "/r/mgmt-eu-west/core/v1/pods/argocd/argocd-application-controller-0" }, globals: phone }
export const PhoneStudioBuilder: Story = { name: "Phone › Studio page builder", args: { initialPath: "/studio/home" }, globals: phone }
