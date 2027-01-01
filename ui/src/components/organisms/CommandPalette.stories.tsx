import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { expect, screen } from "storybook/test"
import { CommandPalette } from "./CommandPalette"

/** ⌘K: pages, forms, clusters and the types of the scope's clusters. */
function Search({ initial }: { initial: string }) {
  const [open, setOpen] = useState(true)
  const [query, setQuery] = useState(initial)
  return <CommandPalette open={open} onOpenChange={setOpen} query={query} onQuery={setQuery} onObjects={() => {}} />
}

const meta = { title: "Organisms/CommandPalette", component: Search, args: { initial: "" } } satisfies Meta<typeof Search>
export default meta
type Story = StoryObj<typeof meta>

export const Opened: Story = {}

/** A type only one of the clusters serves (OpenShift's) is found over all of them. */
export const TypeOfOneCluster: Story = {
  args: { initial: "routes" },
  play: async () => {
    await screen.findByText("routes.route.openshift.io")
  },
}

/** And isn't, with another cluster picked. */
export const TypeOfAnotherCluster: Story = {
  args: { initial: "routes" },
  parameters: { scope: { cluster: "staging-eu-west-1" } },
  play: async () => {
    await screen.findByText("httproutes.gateway.networking.k8s.io")
    expect(screen.queryByText("routes.route.openshift.io")).toBeNull()
  },
}

export const NothingFound: Story = { args: { initial: "no-such-thing" } }
