import type { Meta, StoryObj } from "@storybook/react-vite"
import { useForm } from "@/api/idpHooks"
import { Skeleton } from "@/components/ui/skeleton"
import { blankForm, FormBuilder } from "./FormBuilder"

function BuilderFor({ name }: { name: string }) {
  const form = useForm(name)
  if (!form.data) return <Skeleton className="h-screen" />
  return <FormBuilder form={form.data} />
}

const meta = {
  title: "Organisms/Studio/FormBuilder",
  component: BuilderFor,
  parameters: { layout: "fullscreen", scope: { cluster: "staging-eu-west-1" } },
  args: { name: "web-service" },
  argTypes: { name: { control: "select", options: ["web-service", "namespace", "persistent-volume", "argocd-application", "profile", "postgres-cluster"] } },
} satisfies Meta<typeof BuilderFor>
export default meta
type Story = StoryObj<typeof meta>

/** Fields of several types, in sections, and the objects they make. */
export const WebService: Story = {}
/** A form with a list of items, its fields nested. */
export const Profile: Story = { args: { name: "profile" } }
/** Jordan can open the builder component but cannot save. */
export const CannotSave: Story = { parameters: { persona: "jordan" } }
/** A form nobody has saved: the same builder, a Name that follows the title, and Save creates it. */
export const NewForm: Story = { render: () => <FormBuilder form={blankForm()} onCreated={() => {}} /> }
