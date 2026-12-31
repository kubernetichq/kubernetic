import { changelog, compareVersions, releaseVersion } from "./changelog"
import { embedded } from "./frame"

/**
 * "What's new"'s state, per browser: the version of Kubernetic this browser
 * last ran, so the first start on a newer one tells what changed since.
 */
const STORAGE_KEY = "idp.whatsNew.seen"

function lastSeen(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

function remember(version: string) {
  try {
    localStorage.setItem(STORAGE_KEY, version)
  } catch {
    // Storage refused (a private window): nothing is told next time either, as on a first start.
  }
}

/**
 * Whether this start opens "What's new", and since which version: once per
 * browser, on the first start on a release newer than the one it last ran,
 * when the changelog has something between the two. The version running is
 * remembered either way. A browser that never ran one (a fresh install, or
 * the first version to tell) is told nothing, nor is a build that is no
 * release (`dev`, between tags), which is remembered as nothing, nor the
 * demo mounted on another page (`embedded()`). Decided once per load, so
 * asking again (a remount, React's StrictMode) answers the same, until it is
 * closed (`whatsNewClosed`).
 */
export function whatsNewOnStart(running: string): string | undefined {
  if (!(running in decided)) decided[running] = decide(running)
  return decided[running]
}

/**
 * "What's new" was closed: this start has told it. The shell that opens it is
 * mounted again on coming back from a screen outside it (the Studio's), and
 * would open it again.
 */
export function whatsNewClosed(running: string) {
  decided[running] = undefined
}

const decided: Record<string, string | undefined> = {}

function decide(running: string): string | undefined {
  const run = releaseVersion(running)
  if (!run || embedded()) return undefined
  const seen = lastSeen()
  const since = releaseVersion(seen)
  remember(running.replace(/^v/, ""))
  if (!seen || !since || compareVersions(since, run) >= 0) return undefined
  const told = changelog().some((r) => {
    const v = releaseVersion(r.version)
    return v && compareVersions(v, since) > 0 && compareVersions(v, run) <= 0
  })
  return told ? seen : undefined
}
