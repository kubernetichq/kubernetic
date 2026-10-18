import type { Meta, StoryObj } from "@storybook/react-vite"
import { usePage } from "@/api/idpHooks"
import { Skeleton } from "@/components/ui/skeleton"
import { blankPage, PageBuilder } from "./PageBuilder"

function BuilderFor({ name }: { name: string }) {
  const page = usePage(name)
  if (!page.data) return <Skeleton className="h-screen" />
  return <PageBuilder page={page.data} />
}

const meta = {
  title: "Organisms/Studio/PageBuilder",
  component: BuilderFor,
  parameters: { layout: "fullscreen" },
  args: { name: "home" },
  argTypes: { name: { control: "select", options: ["home", "workloads", "argocd", "payments", "nodes", "studio"] } },
} satisfies Meta<typeof BuilderFor>
export default meta
type Story = StoryObj<typeof meta>

export const Overview: Story = {}
/** Tables publish selectedRow; the pods table and detail pane bind to it. */
export const WithBindings: Story = { args: { name: "workloads" } }
/** Jordan can open the builder component but cannot save (no ui.studio / update on pages). */
export const CannotSave: Story = { parameters: { persona: "jordan" } }
/** A page nobody has saved: the same builder, a Name that follows the title, and Save creates it. */
export const NewPage: Story = { render: () => <PageBuilder page={blankPage("Payments team")} onCreated={() => {}} /> }
