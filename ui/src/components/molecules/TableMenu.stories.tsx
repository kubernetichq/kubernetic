import type { Meta, StoryObj } from "@storybook/react-vite"
import { kubectlCommand } from "@/lib/tableExport"
import { TableMenu } from "./TableMenu"

const data = () => ({
  headers: ["Name", "Ready", "Status", "Restarts", "Age"],
  rows: [
    ["web-7d9c6b5f4-abcde", "1/1", "Running", 0, "2026-01-01T00:00:00Z"],
    ["worker-5f8d7c9b6-fghij", "0/1", "CrashLoopBackOff", 12, "2026-01-02T00:00:00Z"],
  ],
})

const meta = {
  title: "Molecules/TableMenu",
  component: TableMenu,
  args: {
    name: "pods-dev-eu-default",
    data,
    command: kubectlCommand({ group: "", resource: "pods", namespaced: true, clusters: ["dev-eu"], namespace: "default" }),
  },
} satisfies Meta<typeof TableMenu>
export default meta
type Story = StoryObj<typeof meta>

/** Download the rows as CSV, JSON, Markdown or YAML, or copy the `kubectl get` that lists them. */
export const Default: Story = {}
/** Where kubectl reaches nothing (the local store), only the downloads. */
export const NoCommand: Story = { args: { name: "pages", command: undefined } }
