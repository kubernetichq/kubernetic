import { Gauge, KeyRound, Loader2, Lock, TriangleAlert, Unplug } from "lucide-react"
import { useState, type ReactNode } from "react"
import type { ClusterError } from "@/api/types"
import { useSignIn } from "@/app/signIn"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { CONTACT_URL } from "@/components/molecules/ClusterAllowance"
import { cn } from "@/lib/utils"

type Explained = { status?: number; reason?: string; message?: string; cluster?: string }

function describe(e: Explained | undefined) {
  if (e?.reason === "LoginRequired") return { icon: KeyRound, title: "Sign in required" }
  if (e?.reason === "ClusterLimitExceeded") return { icon: Gauge, title: "Past this installation's clusters" }
  if (e?.status === 403) return { icon: Lock, title: "You don't have access" }
  if (e?.status === 404) return { icon: TriangleAlert, title: "Not found" }
  if (e?.status === 503) return { icon: Unplug, title: "Cluster unreachable" }
  if (e?.status === 409) return { icon: TriangleAlert, title: "Conflict" }
  if (e?.status === 422) return { icon: TriangleAlert, title: "Invalid" }
  return { icon: TriangleAlert, title: "Something went wrong" }
}

/** An API error, explained by its HTTP status. An expired login offers to sign in again. */
export function ErrorState({ error, action, className }: { error: unknown; action?: ReactNode; className?: string }) {
  const e = error as Explained | undefined
  const { icon: Icon, title } = describe(e)
  const muted = e?.status === 403 || e?.reason === "LoginRequired"
  const limited = e?.reason === "ClusterLimitExceeded"
  return (
    <div className={cn("flex flex-col items-center gap-2 px-6 py-8 text-center", className)} role="alert">
      <div className={cn("flex size-10 items-center justify-center rounded-full", muted ? "bg-muted text-muted-foreground" : "bg-status-critical/10 text-status-critical")}>
        <Icon className="size-5" />
      </div>
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-lg font-mono text-xs wrap-anywhere text-muted-foreground">{e?.message ?? String(error)}</p>
      {e?.reason === "LoginRequired" && e.cluster && <SignInButton cluster={e.cluster} />}
      {limited && (
        <Button size="sm" variant="outline" asChild>
          <a href={CONTACT_URL} target="_blank" rel="noreferrer">
            Contact us
          </a>
        </Button>
      )}
      {action}
    </div>
  )
}

/**
 * Renews the user's login to a cluster, when the app offers it: the sign-in
 * itself happens in a browser tab the backend opens, so this waits for it.
 */
export function SignInButton({ cluster, size = "sm", label, autoFocus }: { cluster: string; size?: "sm" | "xs"; label?: string; autoFocus?: boolean }) {
  const signIn = useSignIn()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState<string>()
  if (!signIn) return null
  const run = async () => {
    setPending(true)
    setFailed(undefined)
    try {
      await signIn(cluster)
    } catch (err) {
      setFailed((err as Error).message)
    } finally {
      setPending(false)
    }
  }
  return (
    <span className="inline-flex flex-col items-center gap-1">
      <Button size={size} onClick={run} disabled={pending} autoFocus={autoFocus}>
        {pending ? <Loader2 className="animate-spin" /> : <KeyRound />}
        {pending ? "Waiting for sign-in in your browser…" : (label ?? `Sign in to ${cluster}`)}
      </Button>
      {failed && <span className="max-w-lg font-mono text-xs break-words text-status-critical">{failed}</span>}
    </span>
  )
}

/** Shown above fan-out results when some clusters failed: the data is partial. */
export function PartialErrorBanner({ errors, className }: { errors: ClusterError[]; className?: string }) {
  if (!errors.length) return null
  return (
    <Alert variant="warning" className={cn("min-w-0 overflow-hidden py-2", className)}>
      <Unplug className="size-4" />
      <AlertTitle className="text-[13px]">
        Partial results — {errors.length} cluster{errors.length > 1 ? "s" : ""} didn't respond
      </AlertTitle>
      <AlertDescription className="min-w-0 text-xs">
        {errors.map((e) => (
          <span key={e.cluster} className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 overflow-x-auto font-mono whitespace-nowrap">
              {e.cluster}: {e.message}
            </span>
            {e.reason === "LoginRequired" && <SignInButton cluster={e.cluster} size="xs" />}
          </span>
        ))}
      </AlertDescription>
    </Alert>
  )
}
