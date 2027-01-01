import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { expect, screen } from "storybook/test"
import { ObjectSearch } from "./ObjectSearch"

/** ⌘/: an object by its name, in the scope's cluster and namespace. */
function Search({ initial }: { initial: string }) {
  const [open, setOpen] = useState(true)
  const [query, setQuery] = useState(initial)
  return <ObjectSearch open={open} onOpenChange={setOpen} query={query} onQuery={setQuery} onPages={() => {}} />
}

const meta = { title: "Organisms/ObjectSearch", component: Search, args: { initial: "payments" } } satisfies Meta<typeof Search>
export default meta
type Story = StoryObj<typeof meta>

export const AllClusters: Story = {}

/** Only what is in the namespace picked: no Namespaces, nor anything of another. */
export const OneNamespace: Story = {
  args: { initial: "pay" },
  parameters: { scope: { cluster: "staging-eu-west-1", namespace: "payments" } },
  play: async () => {
    await screen.findByText("payments-worker")
    expect(screen.queryByText("Namespace")).toBeNull()
  },
}

/** A pod's whole name, pasted, finds what runs it. */
export const PastedPodName: Story = {
  args: { initial: "payments-worker-7d9f8c6b5-x2k4p" },
  parameters: { scope: { cluster: "staging-eu-west-1" } },
  play: async () => {
    await screen.findByText("payments-worker")
  },
}

/** Nothing typed: the first of each type, by name. */
export const Empty: Story = {
  args: { initial: "" },
  play: async () => {
    await screen.findByText(/open the Deployment list/)
  },
}
/** Nor is a name that only begins as another (the namespace `argo`) a match: it is no pod's. */
export const NothingFound: Story = {
  args: { initial: "argo-foobar" },
  play: async () => {
    await screen.findByText("No results.")
  },
}
