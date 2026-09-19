import type { Meta, StoryObj } from "@storybook/react-vite"
import { Button } from "@/components/ui/button"
import { EmptyState } from "./EmptyState"

const meta = { title: "Atoms/EmptyState", component: EmptyState, args: { title: "No pods match", description: "Try another namespace or clear the search." } } satisfies Meta<typeof EmptyState>
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const WithAction: Story = { args: { icon: "sparkles", title: "No forms yet", action: <Button size="sm">Create a form</Button> } }
