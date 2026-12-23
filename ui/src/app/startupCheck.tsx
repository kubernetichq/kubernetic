import { useEffect, useState, type ReactNode } from "react"
import { DEFAULT_CLUSTER, LOCAL_MODE } from "@/api/idp"
import { useClusters } from "@/api/idpHooks"
import { StartupCheck } from "@/components/organisms/StartupCheck"
import { isMainWindow } from "@/lib/tabs"

// Asked once per browser tab, and by the desktop app's first window alone: a reload goes straight to its screen.
const KEY = "kubernetic:startup-checked"

// How long the first screen waits for the status controller's first probes:
// a fan-out's timeout (each probe's) and a little more.
const WAIT_MS = 12_000

function checked(): boolean {
  try {
    return sessionStorage.getItem(KEY) === "1"
  } catch {
    return false
  }
}

function markChecked() {
  try {
    sessionStorage.setItem(KEY, "1")
  } catch {
    // Without storage, the check lasts as long as the gate is mounted.
  }
}

/**
 * Run locally (the desktop app, or `serve` in a browser), the first screen
 * waits for the clusters to be probed, and asks to sign in to those whose
 * login has expired (`status.reason: LoginRequired`, from the status
 * controller) before rendering its children: otherwise every widget of the
 * first page fails on its own and offers its own "Sign in". It asks once, then
 * gets out of the way; a login expiring later is signed in to where it fails.
 * In oidc mode the controller reaches clusters anonymously, never as the
 * user, so there is nothing to ask.
 */
export function StartupGate({ children }: { children: ReactNode }) {
  const [passed, setPassed] = useState(() => !LOCAL_MODE || checked() || !isMainWindow())
  if (passed) return <>{children}</>
  return (
    <Check
      onDone={() => {
        markChecked()
        setPassed(true)
      }}
    />
  )
}

function Check({ onDone }: { onDone: () => void }) {
  const { clusters, isPending, isError } = useClusters()
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), WAIT_MS)
    return () => clearTimeout(t)
  }, [])

  // A Cluster has no phase until the status controller first probes it.
  const probed = clusters.filter((c) => c.status?.phase).length
  const checking = isPending || (!waited && probed < clusters.length)
  const expired = clusters
    .filter((c) => c.status?.reason === "LoginRequired")
    .map((c) => c.metadata.name)
    .sort((a, b) => Number(b === DEFAULT_CLUSTER) - Number(a === DEFAULT_CLUSTER) || a.localeCompare(b))
  // Nothing to ask (or the clusters can't be read): on to the page. Signed in
  // to the last one, its status clears and the same holds.
  const done = isError || (!checking && expired.length === 0)
  useEffect(() => {
    if (done) onDone()
  }, [done, onDone])

  if (done) return null
  return <StartupCheck checking={checking ? { probed, total: clusters.length } : undefined} expired={expired} current={DEFAULT_CLUSTER} onContinue={onDone} />
}
