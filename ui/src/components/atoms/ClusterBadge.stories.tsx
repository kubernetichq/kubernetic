import type { Meta, StoryObj } from "@storybook/react-vite"
import { ClusterBadge } from "./ClusterBadge"

const meta = { title: "Atoms/ClusterBadge", component: ClusterBadge, args: { name: "prod-eu-west-1", environment: "production" } } satisfies Meta<typeof ClusterBadge>
export default meta
type Story = StoryObj<typeof meta>

export const Production: Story = {}
export const Staging: Story = { args: { name: "staging-eu-west-1", environment: "staging" } }
export const Development: Story = { args: { name: "dev-kind", environment: "development" } }
export const Hub: Story = { args: { name: "mgmt-eu-west", environment: "management" } }
export const UnknownEnvironment: Story = { args: { name: "some-cluster", environment: undefined } }
