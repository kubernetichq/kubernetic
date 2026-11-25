import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import type { MetricsCandidate } from "@/api/types"
import { MetricsCandidatePicker } from "./MetricsCandidatePicker"

const prometheus: MetricsCandidate = { kind: "prometheus", reachable: true, version: "3.5.0", service: { namespace: "monitoring", name: "prometheus-k8s", port: "web", scheme: "http" } }
const thanos: MetricsCandidate = { kind: "thanos", reachable: true, version: "0.39.2", service: { namespace: "monitoring", name: "thanos-query", port: "http", scheme: "http" } }
const locked: MetricsCandidate = {
  kind: "prometheus",
  reachable: false,
  message: "you may not reach it through the API server: that takes get on services/proxy in team-search",
  service: { namespace: "team-search", name: "prometheus", port: "https", scheme: "https" },
}

const openshift: MetricsCandidate = {
  kind: "thanos",
  reachable: true,
  version: "0.41.0",
  route: { namespace: "openshift-monitoring", name: "thanos-querier", host: "thanos-querier-openshift-monitoring.apps.example.com", caData: "LS0tLS1CRUdJTi0tLS0t" },
}
const openshiftRefused: MetricsCandidate = {
  ...openshift,
  reachable: false,
  version: undefined,
  message: "you may not query it: OpenShift's querier takes get on prometheuses/api in openshift-monitoring (the cluster-monitoring-view role)",
}
const openshiftUnread: MetricsCandidate = {
  kind: "thanos",
  reachable: false,
  message: "you may not read its Route, which registering it needs: that takes get on routes in openshift-monitoring",
  route: { namespace: "openshift-monitoring", name: "thanos-querier", host: "" },
}

const meta = {
  title: "Molecules/MetricsCandidatePicker",
  component: MetricsCandidatePicker,
  args: { candidates: [prometheus], value: "monitoring/prometheus-k8s:web", onChange: () => {} },
  decorators: [(S) => <div className="w-[34rem]"><S /></div>],
  render: (args) => {
    const [value, setValue] = useState(args.value)
    return <MetricsCandidatePicker {...args} value={value} onChange={setValue} />
  },
} satisfies Meta<typeof MetricsCandidatePicker>
export default meta
type Story = StoryObj<typeof meta>

export const One: Story = {}
/** A querier comes first: it may front several Prometheuses. */
export const Several: Story = { args: { candidates: [thanos, prometheus, locked], value: "monitoring/thanos-query:http" } }
/** One the user can't reach is offered, saying why. */
export const Unreachable: Story = { args: { candidates: [locked], value: "" } }
export const NoneFound: Story = { args: { candidates: [], value: "" } }
/** OpenShift's own querier, by its Route in place of its Services, which never answer through the API server. */
export const OpenShift: Story = { args: { candidates: [openshift, prometheus], value: "route:openshift-monitoring/thanos-querier" } }
/** The Route, which this user may not query: others with `cluster-monitoring-view` may, so it is still offered. */
export const OpenShiftRefused: Story = { args: { candidates: [openshiftRefused], value: "" } }
/** A Route the user may not read can't be recorded: listed, saying why, not picked. */
export const OpenShiftUnread: Story = { args: { candidates: [openshiftUnread], value: "" } }
/** The others as named sources: those that answered start ticked and named after their Service, one that didn't starts unticked. */
export const WithSources: Story = {
  args: { candidates: [thanos, prometheus, { ...prometheus, service: { namespace: "postgres-operator", name: "crunchy-prometheus", port: "9090", scheme: "http" } }, locked], value: "monitoring/thanos-query:http" },
  render: (args) => {
    const [value, setValue] = useState(args.value)
    const [sources, setSources] = useState<Map<string, string>>(
      () => new Map([["monitoring/prometheus-k8s:web", "k8s"], ["postgres-operator/crunchy-prometheus:9090", "crunchy"]]),
    )
    return (
      <MetricsCandidatePicker
        {...args}
        value={value}
        onChange={setValue}
        sources={sources}
        onSourceChange={(key, name) =>
          setSources((m) => {
            const next = new Map(m)
            if (name === null) next.delete(key)
            else next.set(key, name || key.split("/")[1].split(":")[0])
            return next
          })
        }
      />
    )
  },
}
export const Disabled: Story ={ args: { candidates: [thanos, prometheus], disabled: true } }
