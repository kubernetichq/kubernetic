import type { Meta, StoryObj } from "@storybook/react-vite"
import { StartupCheck } from "./StartupCheck"

/** The first screen run locally (the desktop app, or `serve` in a browser): its clusters probed, then those whose login has expired to sign in to before the first page. */
const meta = {
  title: "Organisms/StartupCheck",
  component: StartupCheck,
  parameters: { layout: "fullscreen" },
  args: { expired: [], onContinue: () => {} },
} satisfies Meta<typeof StartupCheck>
export default meta
type Story = StoryObj<typeof meta>

export const Checking: Story = { args: { checking: { probed: 3, total: 7 } } }

export const OneExpired: Story = { args: { expired: ["gke-example-dev"], current: "gke-example-dev" } }

export const SeveralExpired: Story = {
  args: {
    expired: ["gke-example-prod", "default/api-example-ocp:6443/someone", "gke-example-staging"],
    current: "gke-example-prod",
  },
}
