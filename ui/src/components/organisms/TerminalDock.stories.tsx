import type { Meta, StoryObj } from "@storybook/react-vite"
import { useEffect, useRef } from "react"
import { api } from "@/api/client"
import { useTerminals } from "@/app/terminals"
import { TerminalDock } from "./TerminalDock"
import { SHELL } from "./TerminalMenuItem"
import { podRef } from "./usePodSets"

/** Opens a shell in each named pod's first container, as "Open in panel" would. */
function OpenShells({ cluster, pods }: { cluster: string; pods: { namespace: string; prefix: string }[] }) {
  const terminals = useTerminals()
  const done = useRef(false)
  useEffect(() => {
    if (done.current) return
    done.current = true
    ;(async () => {
      for (const p of pods) {
        const { items } = await api.list({ cluster, group: "", version: "v1", resource: "pods", namespace: p.namespace })
        const pod = items.find((i) => i.metadata.name.startsWith(p.prefix) && i.status?.containerStatuses?.[0]?.state?.running)
        if (pod) terminals.open(podRef(pod), pod.spec.containers[0].name, SHELL)
      }
    })()
  }, [cluster, pods, terminals])
  return null
}

const meta = {
  title: "Organisms/TerminalDock",
  component: TerminalDock,
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <div className="flex min-h-svh flex-col">
        <p className="flex-1 p-6 text-sm text-muted-foreground">Screens render here; the panel stays under them while you navigate.</p>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof TerminalDock>
export default meta
type Story = StoryObj<typeof meta>

const SHELLS = [
  { namespace: "payments", prefix: "payments-api" },
  { namespace: "payments", prefix: "payments-db" },
  { namespace: "flux-system", prefix: "source-controller" },
]

/** Three shells: an app, Postgres, and a distroless controller whose exec exits 126. */
export const MultipleTerminals: Story = {
  render: () => (
    <>
      <OpenShells cluster="prod-eu-west-1" pods={SHELLS} />
      <TerminalDock />
    </>
  ),
}
