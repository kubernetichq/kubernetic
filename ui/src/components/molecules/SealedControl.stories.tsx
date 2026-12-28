import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import type { SealedValue } from "@/lib/seal"
import { SealedControl, type SealingInfo } from "./SealedControl"

const one = { namespace: "kube-system", name: "sealed-secrets-controller", certificate: "-----BEGIN CERTIFICATE-----" }
const found: SealingInfo = { loading: false, waiting: false, controllers: [one], picked: one }

function Harness({ initial, sealing, disabled }: { initial: SealedValue; sealing?: SealingInfo; disabled?: boolean }) {
  const [value, setValue] = useState(initial)
  return (
    <div className="w-96">
      <SealedControl id="data" value={value} onChange={setValue} sealing={sealing} disabled={disabled} />
    </div>
  )
}

const blank: SealedValue = { scope: "strict", entries: [{ key: "", text: "" }] }
const typed: SealedValue = { scope: "strict", entries: [{ key: "API_KEY", text: "example-value" }, { key: "config.yaml", text: "endpoint: https://example.com\nretries: 3" }] }

const meta = { title: "Molecules/SealedControl", component: Harness, args: { initial: typed, sealing: found } } satisfies Meta<typeof Harness>
export default meta
type Story = StoryObj<typeof meta>

export const New: Story = { args: { initial: blank } }
export const Typed: Story = {}
/** An edit: what is there can be kept, replaced or taken out, and its scope holds while any is kept. */
export const Editing: Story = { args: { initial: { scope: "namespace-wide", entries: [{ key: "username", kept: "AgBy8h" }, { key: "password", kept: "AgCf2k", text: "" }] } } }
export const NoClusterYet: Story = { args: { sealing: { loading: false, waiting: true } } }
export const Looking: Story = { args: { sealing: { loading: true, waiting: false } } }
export const NoController: Story = { args: { sealing: { loading: false, waiting: false, controllers: [] } } }
export const NoCertificate: Story = { args: { sealing: { loading: false, waiting: false, controllers: [{ ...one, certificate: undefined, message: "you may not reach it through the API server: that takes get on services/proxy in kube-system" }] } } }
export const LookingFailed: Story = { args: { sealing: { loading: false, waiting: false, error: new Error("services is forbidden") } } }
export const SeveralControllers: Story = { args: { sealing: { loading: false, waiting: false, controllers: [one, { ...one, namespace: "team-a", name: "sealed-secrets" }] } } }
/** One that only looks like a controller, with nothing behind it: listed, never picked. */
export const SeveralOneWithoutCertificate: Story = { args: { sealing: { loading: false, waiting: false, controllers: [one, { namespace: "demo", name: "lookalike", message: 'no endpoints available for service "lookalike"' }] } } }
export const PastedCertificate: Story = { args: { initial: { ...typed, certificate: "" } } }
export const Disabled: Story = { args: { disabled: true } }
