import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { ResourceGraph, type GraphNode } from "./ResourceGraph"

const meta = { title: "Molecules/ResourceGraph", component: ResourceGraph } satisfies Meta<typeof ResourceGraph>
export default meta
type Story = StoryObj<typeof meta>

const synced = (health?: string, sync = "Synced") => [...(health ? [{ label: "Health", value: health, intent: health === "Healthy" ? ("good" as const) : health === "Degraded" ? ("critical" as const) : ("warning" as const) }] : []), { label: "Sync", value: sync, intent: sync === "Synced" ? ("good" as const) : ("warning" as const) }]
const pod = (name: string, status: string): GraphNode => ({ id: name, kind: "Pod", name, icon: "box", badges: [{ label: "Status", value: status, intent: status === "Running" ? "good" : "critical" }] })

/** An Argo CD application: what it applied, and what those own in turn. */
const app: GraphNode = {
  id: "app",
  kind: "Application",
  name: "payments-prod-eu",
  icon: "git-branch",
  badges: synced("Degraded", "OutOfSync"),
  children: [
    { id: "cm", kind: "ConfigMap", name: "payments-api-config", icon: "file-code", badges: synced(undefined, "OutOfSync") },
    {
      id: "deploy",
      kind: "Deployment",
      name: "payments-api",
      icon: "layers",
      badges: synced("Healthy"),
      children: [
        { id: "rs-old", kind: "ReplicaSet", name: "payments-api-5d8f9c7b6a", icon: "layers", badges: [{ label: "Status", value: "ScaledDown", intent: "warning" }] },
        { id: "rs", kind: "ReplicaSet", name: "payments-api-7c9d4f5b8e", icon: "layers", badges: [{ label: "Status", value: "Available", intent: "good" }], children: [pod("payments-api-7c9d4f5b8e-x2k4p", "Running"), pod("payments-api-7c9d4f5b8e-q8m1z", "Running")] },
      ],
    },
    {
      id: "worker",
      kind: "Deployment",
      name: "payments-worker",
      icon: "layers",
      badges: synced("Degraded"),
      children: [{ id: "rs-w", kind: "ReplicaSet", name: "payments-worker-6b7c8d9e0f", icon: "layers", badges: [{ label: "Status", value: "Progressing", intent: "warning" }], children: [pod("payments-worker-6b7c8d9e0f-a1b2c", "CrashLoopBackOff"), pod("payments-worker-6b7c8d9e0f-d3e4f", "Running")] }],
    },
    { id: "svc", kind: "Service", name: "payments-api", icon: "network", badges: synced("Healthy"), children: [{ id: "eps", kind: "EndpointSlice", name: "payments-api-k7x2q", icon: "network" }] },
  ],
}

/** Clicking a node selects it; the ‹ / count buttons collapse and expand its children. */
export const Application: Story = {
  args: { root: app },
  render: (args) => {
    const [selected, setSelected] = useState<string>()
    return <ResourceGraph {...args} selectedId={selected} onOpen={(n) => setSelected(n.id)} />
  },
}

/** Without `onOpen`, nodes with an `href` are links to the object's page. */
export const Links: Story = { args: { root: { ...app, children: app.children!.map((c) => ({ ...c, href: "#" })) } } }

/** Nothing reported yet: the root alone. */
export const RootOnly: Story = { args: { root: { id: "app", kind: "Application", name: "storefront-edge", icon: "git-branch", badges: synced("Unknown", "Unknown") } } }

/** Rollout history: the scaled-down ReplicaSets stack behind the active one, unfolded by the + beneath it. */
export const StackedHistory: Story = {
  args: {
    root: {
      id: "deploy",
      kind: "Deployment",
      name: "payments-api",
      icon: "layers",
      badges: [{ label: "Status", value: "Available", intent: "good" }],
      children: [
        { id: "rs-1", kind: "ReplicaSet", name: "payments-api-5d8f9c7b6a", icon: "layers", badges: [{ label: "Status", value: "ScaledDown", intent: "neutral" }], history: true },
        { id: "rs-2", kind: "ReplicaSet", name: "payments-api-6e9a0d8c7b", icon: "layers", badges: [{ label: "Status", value: "ScaledDown", intent: "neutral" }], history: true },
        { id: "rs", kind: "ReplicaSet", name: "payments-api-7c9d4f5b8e", icon: "layers", badges: [{ label: "Status", value: "Available", intent: "good" }], children: [pod("payments-api-7c9d4f5b8e-x2k4p", "Running"), pod("payments-api-7c9d4f5b8e-q8m1z", "Running")] },
        { id: "svc", kind: "Service", name: "payments-api", icon: "network" },
      ],
    },
  },
}

/** Finished Jobs stack behind the newest of them, below those running; a failed one stays in sight. */
export const StackedFinished: Story = {
  args: {
    root: {
      id: "sj",
      kind: "ScaledJob",
      name: "invoice-render",
      icon: "play",
      badges: [{ label: "Status", value: "Active", intent: "good" }],
      children: [
        { id: "job-6", kind: "Job", name: "invoice-render-tl5f4", icon: "play", badges: [{ label: "Status", value: "Running", intent: "good" }], children: [pod("invoice-render-tl5f4-vc8ws", "Running")] },
        { id: "job-5", kind: "Job", name: "invoice-render-dwhwj", icon: "play", badges: [{ label: "Status", value: "Running", intent: "good" }], children: [pod("invoice-render-dwhwj-tsz6p", "Running")] },
        { id: "job-4", kind: "Job", name: "invoice-render-lktjt", icon: "play", badges: [{ label: "Status", value: "Complete", intent: "info" }], finished: true },
        { id: "job-3", kind: "Job", name: "invoice-render-dcbx5", icon: "play", badges: [{ label: "Status", value: "Failed", intent: "critical" }] },
        { id: "job-2", kind: "Job", name: "invoice-render-jrkfd", icon: "play", badges: [{ label: "Status", value: "Complete", intent: "info" }], finished: true },
        { id: "job-1", kind: "Job", name: "invoice-render-fs2hh", icon: "play", badges: [{ label: "Status", value: "Complete", intent: "info" }], finished: true },
      ],
    },
  },
}

/** Traffic: an HTTPRoute's backends on flowing dashed edges labelled with their paths, and each Service's pods. */
export const Traffic: Story = {
  args: {
    currentId: "route",
    root: {
      id: "route",
      kind: "HTTPRoute",
      name: "payments-api",
      icon: "route",
      children: [
        { id: "svc", kind: "Service", name: "payments-api", icon: "network", relation: "routes", edgeLabel: "/api, /v1", children: [{ ...pod("payments-api-7c9d4f5b8e-x2k4p", "Running"), relation: "selects" }, { ...pod("payments-api-7c9d4f5b8e-q8m1z", "Running"), relation: "selects" }] },
        { id: "svc-legacy", kind: "Service", name: "payments-legacy", icon: "network", relation: "routes", edgeLabel: "/legacy", badges: [{ label: "Status", value: "Not found", intent: "critical" }] },
      ],
    },
  },
}

/** What sends the current node traffic is beside what manages it, each edge with what it is sent for. */
export const Senders: Story = {
  args: {
    currentId: "svc",
    senders: [
      { id: "route", kind: "HTTPRoute", name: "payments-api", icon: "route", relation: "sends", edgeLabel: "/api, /v1", badges: [{ label: "Status", value: "Accepted", intent: "good" }] },
      { id: "route-legacy", kind: "HTTPRoute", name: "payments-legacy", icon: "route", relation: "sends", edgeLabel: "/legacy", badges: [{ label: "Status", value: "NotAccepted", intent: "critical" }] },
    ],
    root: {
      id: "app",
      kind: "Kustomization",
      name: "payments",
      icon: "layers",
      children: [{ id: "svc", kind: "Service", name: "payments-api", icon: "network", children: [{ ...pod("payments-api-7c9d4f5b8e-x2k4p", "Running"), relation: "selects" }] }],
    },
  },
}

/** Seen from one of its pods: the Deployment that owns it at the root, the pod it is seen from dashed. */
export const SeenFromAPod: Story = {
  args: { root: app.children![1], currentId: "payments-api-7c9d4f5b8e-q8m1z" },
  render: (args) => {
    const [selected, setSelected] = useState<string>()
    return <ResourceGraph {...args} selectedId={selected} onOpen={(n) => setSelected(n.id)} />
  },
}
