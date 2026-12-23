import type { Meta, StoryObj } from "@storybook/react-vite"
import { Server } from "lucide-react"
import { useState } from "react"
import { PickerMenu } from "./PickerMenu"

const OPTIONS = [
  { value: "*", label: "All clusters", all: true },
  { value: "prod-eu-west-1", label: "prod-eu-west-1" },
  { value: "prod-us-east-1", label: "prod-us-east-1" },
  { value: "staging-eu-west-1", label: "staging-eu-west-1" },
]

const meta = {
  title: "Molecules/PickerMenu",
  component: PickerMenu,
  args: {
    label: "Cluster",
    icon: <Server className="size-3.5" />,
    value: "*",
    display: "All clusters",
    options: OPTIONS,
    tooltip: "Cluster",
    shortcut: "C",
    open: false,
    onChange: () => {},
    onOpenChange: () => {},
  },
  // Open and value are the story's own state, so picking works.
  render: function Render(args) {
    const [open, setOpen] = useState(args.open)
    const [value, setValue] = useState(args.value)
    return (
      <PickerMenu
        {...args}
        open={open}
        onOpenChange={setOpen}
        value={value}
        display={OPTIONS.find((o) => o.value === value)?.label ?? value}
        onChange={setValue}
      />
    )
  },
} satisfies Meta<typeof PickerMenu>
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const Open: Story = { args: { open: true, value: "prod-eu-west-1" }, parameters: { layout: "padded" } }
/** The screen on show doesn't use this choice: it doesn't open. */
export const ReadOnly: Story = { args: { readOnly: true, tooltip: "Cluster · not used on this screen" } }
export const Loading: Story = { args: { open: true, options: [], loading: true } }
/** What is typed can be picked though it isn't listed: a namespace the user may not list namespaces to find. */
export const TypedValue: Story = {
  args: {
    open: true,
    label: "Namespace",
    value: "",
    options: [{ value: "", label: "All namespaces", all: true }],
    placeholder: "Type a namespace…",
    note: "You may not list namespaces here: type the name of one.",
    custom: (typed) => ({ value: typed, label: `Use ${typed}` }),
  },
  parameters: { layout: "padded" },
}

const NAMESPACES = ["default", "payments", "storefront", "search"]
/** Several can be picked: a click picks one alone; its box, ⌘-click or ⌘Enter adds it or takes it off. */
export const Several: Story = {
  args: { label: "Namespace", open: true },
  parameters: { layout: "padded" },
  render: function Render(args) {
    const [open, setOpen] = useState(args.open)
    const [picked, setPicked] = useState(["payments", "storefront"])
    return (
      <PickerMenu
        {...args}
        open={open}
        onOpenChange={setOpen}
        value={picked.join("|")}
        display={picked.length > 1 ? `${picked[0]} +${picked.length - 1}` : picked[0] || "All namespaces"}
        options={[{ value: "", label: "All namespaces", single: true, all: true }, ...NAMESPACES.map((n) => ({ value: n, label: n }))]}
        selected={picked}
        onChange={(v) => setPicked(v ? [v] : [])}
        onToggle={(v) => setPicked((p) => (p.includes(v) ? p.filter((x) => x !== v) : [...p, v].sort()))}
      />
    )
  },
}

/** Those picked lately come first, under "All namespaces"; typing searches the whole list as one. With few to pick from, none are listed apart. */
export const Recent: Story = {
  args: {
    label: "Namespace",
    open: true,
    value: "",
    display: "All namespaces",
    recent: ["payments", "storefront"],
    options: [
      { value: "", label: "All namespaces", single: true, all: true },
      ...["argocd", "cert-manager", "default", "kube-system", "monitoring", "payments", "platform", "search", "storefront"].map((n) => ({ value: n, label: n })),
    ],
  },
  parameters: { layout: "padded" },
}

// Up to Kubernetes' 63 characters, and `foo` among many names that contain it.
const LONG_NAMESPACES = [
  "observability-opentelemetry-collector-gateway-production-eu-001",
  "preview-storefront-pr-4821-feature-checkout-redesign-a1b2c3d4",
  "kube-prometheus-stack-alertmanager-notifications-staging",
  "team-payments-reconciliation-worker-staging-eu-west-1",
  "foo",
  "bar-foojob-1",
  "bar-foojob-2",
  "baz-foojob-8",
  "baz-foojob-3034",
  "qux-foojob-7",
  "default",
].sort()
/**
 * Long names, as the top bar's namespace picker shows them: the button cuts
 * the picked one short, and the list widens to fit them, up to 40rem and the
 * window's room. Past that a name is cut short, and hovering it shows it whole.
 * Typing `foo` puts `foo` first, ahead of the names that only contain it.
 */
export const LongNames: Story = {
  args: { label: "Namespace", open: true },
  parameters: { layout: "padded" },
  render: function Render(args) {
    const [open, setOpen] = useState(args.open)
    const [picked, setPicked] = useState(["observability-opentelemetry-collector-gateway-production-eu-001"])
    return (
      <PickerMenu
        {...args}
        open={open}
        onOpenChange={setOpen}
        value={picked.join("|")}
        display={picked.length > 1 ? `${picked[0]} +${picked.length - 1}` : picked[0] || "All namespaces"}
        options={[
          { value: "", label: "All namespaces", single: true, all: true },
          ...LONG_NAMESPACES.map((n) => ({ value: n, label: <span className="font-mono text-xs">{n}</span> })),
        ]}
        selected={picked}
        onChange={(v) => setPicked(v ? [v] : [])}
        onToggle={(v) => setPicked((p) => (p.includes(v) ? p.filter((x) => x !== v) : [...p, v].sort()))}
      />
    )
  },
}
