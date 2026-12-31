import type { Meta, StoryObj } from "@storybook/react-vite"
import type { PortForward } from "@/api/types"
import { PortForwardList } from "./PortForwardList"

const forward = (f: Partial<PortForward> & Pick<PortForward, "id">): PortForward => ({
  target: { cluster: "dev-k3d", namespace: "shop", service: "web", port: "http", object: "service/web" },
  address: "127.0.0.1",
  localPort: 8080,
  pod: "web-7d9f8c6b5d-x2x4q",
  podPort: 8080,
  phase: "Active",
  started: "2026-01-01T10:00:00Z",
  ...f,
})

const meta = {
  title: "Molecules/PortForwardList",
  component: PortForwardList,
  args: { onReconnect: () => {}, onStop: () => {}, forwards: [] },
  decorators: [(S) => <div className="w-80 rounded-md border bg-popover"><S /></div>],
} satisfies Meta<typeof PortForwardList>
export default meta
type Story = StoryObj<typeof meta>

export const Empty: Story = {}

/** One of each phase: a Service's, a workload's moving through a rollout, a pod gone, one starting. */
export const Phases: Story = {
  args: {
    forwards: [
      forward({ id: "a" }),
      forward({
        id: "b",
        target: { cluster: "dev-k3d", namespace: "shop", selector: "app=api", port: "grpc", object: "deployment/api" },
        localPort: 9090,
        pod: undefined,
        podPort: 9090,
        phase: "Reconnecting",
        message: "pod api-6c4f9b7d8-k2l9p is going",
      }),
      forward({
        id: "c",
        target: { cluster: "staging-eu", namespace: "data", pod: "postgres-0", port: "5432", object: "pod/postgres-0" },
        localPort: 5432,
        pod: undefined,
        podPort: 5432,
        phase: "Failed",
        message: 'pods "postgres-0" not found',
      }),
      forward({ id: "d", localPort: 0, phase: "Starting", target: { cluster: "dev-k3d", namespace: "shop", service: "admin", port: "https", object: "service/admin" } }),
    ],
  },
}

/** Active, but the last connection failed: nothing listens on the pod's port. */
export const ConnectionRefused: Story = {
  args: {
    forwards: [
      forward({
        id: "a",
        localPort: 9999,
        podPort: 9999,
        target: { cluster: "dev-k3d", namespace: "shop", service: "web", port: "9999", object: "service/web" },
        lastError: "an error occurred forwarding: error forwarding port 9999 to pod web-7d9f8c6b5d-x2x4q: dial tcp4 127.0.0.1:9999: connect: connection refused",
      }),
    ],
  },
}
