import type { Meta, StoryObj } from "@storybook/react-vite"
import { TimeseriesCard, type TimeseriesSeries } from "./TimeseriesCard"

const END = 1_758_700_800
const STEP = 15
const START = END - 3600
const Mi = 2 ** 20

/** A deterministic wander around `base`, with a gap where `gap` says. */
function series(key: string, base: number, amp: number, seed: number, gap?: [number, number]): TimeseriesSeries {
  const points: [number, number][] = []
  for (let t = START, i = 0; t <= END; t += STEP, i++) {
    if (gap && i >= gap[0] && i < gap[1]) continue
    points.push([t, Math.max(0, base + amp * Math.sin(i / 17 + seed) + amp * 0.35 * Math.sin(i * 0.9 + seed * 3))])
  }
  return { key, label: key, points }
}

const meta = {
  title: "Molecules/TimeseriesCard",
  component: TimeseriesCard,
  args: { title: "CPU", description: "Cores used, per container", unit: "cpu", series: [series("app", 0.32, 0.12, 1)], start: START, end: END, step: STEP },
  decorators: [(S) => <div className="w-[36rem]"><S /></div>],
} satisfies Meta<typeof TimeseriesCard>
export default meta
type Story = StoryObj<typeof meta>

/** One series: a line over a faint wash, no legend (the title names it). Hover or focus and use the arrow keys to read it. */
export const Single: Story = {}
/** Judged by its request and limit: labelled hairlines on the same axis. */
export const WithReferences: Story = { args: { references: [{ label: "request", value: 0.25 }, { label: "limit", value: 0.5 }] } }
/** Several containers: a legend, and the tooltip reads them all at once. */
export const PerContainer: Story = {
  args: {
    title: "Memory",
    description: "Working set, per container",
    unit: "bytes",
    series: [series("app", 410 * Mi, 60 * Mi, 1), series("istio-proxy", 62 * Mi, 6 * Mi, 2), series("log-shipper", 120 * Mi, 25 * Mi, 3)],
  },
}
/** A restart: the line breaks where the container wasn't running, rather than bridging the gap. */
export const WithGap: Story = { args: { series: [series("app", 0.32, 0.12, 1, [90, 110])] } }
export const Throttling: Story = { args: { title: "CPU throttling", description: "Share of CPU periods its limit held a container back", unit: "ratio", series: [series("app", 0.08, 0.07, 4)] } }
export const Network: Story = {
  args: { title: "Network", description: "Bytes a second through the pod's interfaces", unit: "bytesPerSecond", series: [{ ...series("received", 1.4e6, 5e5, 1), label: "Received" }, { ...series("sent", 4.2e5, 1.5e5, 2), label: "Sent" }] },
}
/** Refetching (a new range): the last render stays, faded. */
export const Refreshing: Story = { args: { refreshing: true } }
export const Loading: Story = { args: { loading: true } }
export const Error: Story = { args: { error: "You may not query this cluster's Prometheus (get on services/proxy)." } }
export const Note: Story = { args: { title: "CPU throttling", unit: "ratio", note: "No container sets a CPU limit, so none is throttled." } }
export const Empty: Story = { args: { series: [] } }
/** Hover the title: where its numbers come from. A Service opens its screen; OpenShift's querier Route also opens the query in its own UI. */
export const WithProvenance: Story = {
  args: {
    provenance: {
      queries: ['sum(rate(container_cpu_usage_seconds_total{namespace="storefront",container!=""}[60s]))'],
      seconds: 3600,
      origins: [
        { cluster: "prod-eu-west-1", target: { kind: "prometheus", service: { namespace: "monitoring", name: "prometheus-k8s", port: "web" } } },
        {
          cluster: "ocp-prod",
          target: { kind: "thanos", route: { namespace: "openshift-monitoring", name: "thanos-querier", host: "thanos-querier-openshift-monitoring.apps.ocp.example" } },
        },
      ],
    },
  },
}
