import { KeyRound, Loader2 } from "lucide-react"
import { SignInButton } from "@/components/molecules/ErrorState"
import { Button } from "@/components/ui/button"

/**
 * The first screen run locally, before the first page: while the clusters
 * are probed, how many have answered; then the ones whose login has expired,
 * each with its "Sign in" (which opens the browser). `onContinue` goes on to
 * the page, signed in or not.
 */
export function StartupCheck({
  checking,
  expired,
  current,
  onContinue,
}: {
  /** While the clusters are probed: how many have been, of how many. */
  checking?: { probed: number; total: number }
  /** The clusters to sign in to again, the current one first. */
  expired: string[]
  /** The kubeconfig's current context, marked in the list. */
  current?: string
  onContinue: () => void
}) {
  return (
    <main className="flex min-h-(--screen-svh) items-center justify-center bg-background px-4 py-12">
      {checking ? (
        <div className="flex flex-col items-center gap-3 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-5 animate-spin" />
          <span>
            Checking your clusters
            {checking.total > 0 && (
              <span className="ml-1.5 font-mono text-xs">
                {checking.probed}/{checking.total}
              </span>
            )}
          </span>
          <Button variant="ghost" size="xs" onClick={onContinue}>
            Skip
          </Button>
        </div>
      ) : (
        <div className="flex w-full max-w-md flex-col gap-5 rounded-xl border bg-card p-6 shadow-sm" role="dialog" aria-labelledby="startup-check-title">
          <div className="flex items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <KeyRound className="size-4" />
            </div>
            <div className="flex flex-col gap-1">
              <h1 id="startup-check-title" className="text-base font-semibold">
                Sign in to your clusters
              </h1>
              <p className="text-sm text-muted-foreground">Your login to {expired.length === 1 ? "this cluster" : "these clusters"} has expired. Signing in opens your browser.</p>
            </div>
          </div>
          <ul className="flex flex-col divide-y rounded-lg border">
            {expired.map((name, i) => (
              <li key={name} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-mono text-xs select-text" title={name}>
                    {name}
                  </span>
                  {name === current && <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">current</span>}
                </span>
                <SignInButton cluster={name} size="xs" label="Sign in" autoFocus={i === 0} />
              </li>
            ))}
          </ul>
          <div className="flex justify-end">
            <Button variant="ghost" size="sm" onClick={onContinue}>
              Continue without signing in
            </Button>
          </div>
        </div>
      )}
    </main>
  )
}
