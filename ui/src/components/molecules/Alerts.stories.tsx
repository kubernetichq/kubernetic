import type { Meta, StoryObj } from "@storybook/react-vite"
import { CircleCheck, Lock, TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { PartialErrorBanner } from "./ErrorState"

const meta = { title: "Molecules/Alerts" } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const longMessage =
  'Get "https://edge-fra-01.acme.io:6443/apis/apps/v1/deployments?limit=500": tls: failed to verify certificate: x509: certificate signed by unknown authority (possibly because of "crypto/rsa: verification error" while trying to verify candidate authority certificate "kubernetes")'

/** Every inline alert tone, as the app uses them. */
export const Tones: Story = {
  render: () => (
    <div className="grid max-w-3xl gap-4">
      <Alert>
        <AlertDescription className="text-xs">
          Some of this could not be read from <span className="font-mono">prod-eu-west-1</span>, so the graph may be incomplete.
        </AlertDescription>
      </Alert>
      <Alert variant="warning">
        <Lock />
        <AlertTitle>Your access policies don't allow this</AlertTitle>
        <AlertDescription>
          You can't create Deployment payments-api in <span className="font-mono">prod-eu-west-1</span>.
        </AlertDescription>
      </Alert>
      <Alert variant="destructive">
        <TriangleAlert />
        <AlertTitle>Creation failed</AlertTitle>
        <AlertDescription className="font-mono text-xs break-words">{longMessage}</AlertDescription>
      </Alert>
      <Alert variant="success">
        <CircleCheck />
        <AlertTitle>Created in prod-eu-west-1</AlertTitle>
        <AlertDescription>Deployment payments-api, Service payments-api</AlertDescription>
      </Alert>
    </div>
  ),
}

/** Fan-out results with failed clusters. A long error scrolls sideways on its own line. */
export const PartialResults: Story = {
  render: () => (
    <div className="max-w-3xl">
      <PartialErrorBanner
        errors={[
          { cluster: "edge-ap-south-1", status: 503, message: "dial tcp: i/o timeout" },
          { cluster: "edge-eu-central-1", status: 503, message: longMessage },
          { cluster: "prod-us-east-1", status: 401, reason: "LoginRequired", message: "your login to cluster prod-us-east-1 has expired: getting credentials: exec: executable gke-gcloud-auth-plugin failed with exit code 1" },
        ]}
      />
    </div>
  ),
}

/** Toasts confirm a finished action; they stack bottom-right and dismiss themselves. */
export const Toasts: Story = {
  render: () => (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => toast.success("Saved Deployment payments-api", { description: "in prod-eu-west-1" })}>
        Success
      </Button>
      <Button variant="outline" onClick={() => toast.info("Rollout started")}>
        Info
      </Button>
      <Button variant="outline" onClick={() => toast.warning("2 clusters didn't respond")}>
        Warning
      </Button>
      <Button variant="outline" onClick={() => toast.error("Saving failed", { description: "admission webhook denied the request" })}>
        Error
      </Button>
    </div>
  ),
}
