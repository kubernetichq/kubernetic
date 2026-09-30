import type { Meta, StoryObj } from "@storybook/react-vite"
import { Link, useLocation } from "react-router"
import { useNavTitle } from "@/app/navHistory"
import { HistoryButtons } from "./HistoryButtons"

const meta = { title: "Molecules/HistoryButtons", component: HistoryButtons } satisfies Meta<typeof HistoryButtons>
export default meta
type Story = StoryObj<typeof meta>

/** A fresh session: nothing to go back or forward to yet. */
export const Empty: Story = {}

function Page({ title }: { title: string }) {
  useNavTitle(title, "box")
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">Now on: {title}</p>
      <div className="flex gap-2">
        <Link to="/pods" className="text-sm text-primary underline underline-offset-4">
          Pods
        </Link>
        <Link to="/deployments" className="text-sm text-primary underline underline-offset-4">
          Deployments
        </Link>
        <Link to="/services" className="text-sm text-primary underline underline-offset-4">
          Services
        </Link>
      </div>
    </div>
  )
}

/** Follow a few links, then use Back/Forward, or hold either one for the jump menu. */
export const Navigating: Story = {
  parameters: { route: "/pods", routePath: "/:page" },
  render: function Render() {
    return (
      <div className="flex flex-col gap-4">
        <HistoryButtons />
        <PageForRoute />
      </div>
    )
  },
}

function PageForRoute() {
  const page = useLocation().pathname.slice(1) || "pods"
  return <Page title={page[0].toUpperCase() + page.slice(1)} />
}
