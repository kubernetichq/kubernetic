import type { Meta, StoryObj } from "@storybook/react-vite"
import { TruncatedText } from "./TruncatedText"

const meta = {
  title: "Atoms/TruncatedText",
  component: TruncatedText,
  args: { text: "prometheus-prometheus-community-kube-prometheus-db-prometheus-prometheus-community-kube-prometheus-0" },
} satisfies Meta<typeof TruncatedText>
export default meta
type Story = StoryObj<typeof meta>

/** A PersistentVolumeClaim's name, cut to fit; hover for all of it and a copy button. */
export const Long: Story = {}
/** Fits: no ellipsis and no tooltip. */
export const Short: Story = { args: { text: "prometheus-community-grafana" } }
const middlewares = ["rate-limit-per-client-ip", "strip-api-prefix", "security-headers-strict", "compress"]
const link = (name: string) => (
  <a href="#" className="font-mono text-xs font-medium text-foreground underline-offset-4 hover:text-primary hover:underline">
    {name}
  </a>
)

/** A route's middlewares, cut to fit: hover for one per line, each its own link with its own copy button. */
export const List: Story = {
  decorators: [(Story) => <div className="w-64">{Story()}</div>],
  args: {
    text: middlewares.join(", "),
    items: middlewares.map((name) => ({ text: name, content: link(name) })),
    children: (
      <span>
        {middlewares.map((name, i) => (
          <span key={name}>
            {i > 0 && ", "}
            {link(name)}
          </span>
        ))}
      </span>
    ),
  },
}
/** Truncates the element it is given, keeping it a link. */
export const Link: Story = {
  args: {
    children: (
      <a href="#" className="font-medium text-foreground underline-offset-4 hover:text-primary hover:underline">
        prometheus-prometheus-community-kube-prometheus-db-prometheus-prometheus-community-kube-prometheus-0
      </a>
    ),
  },
}
