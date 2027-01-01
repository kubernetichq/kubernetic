/** What a header that isn't about being well ends with: True is no state to be proud of, so it is a checkbox, not a word. */
const UNWELL = /(paused|suspended|failed|degraded|drifted|disabled|deprecated|stalled|expired|archived|terminated|blocked|rejected)$/i

/** The state a header names by its last word (`Refs resolved`, `Control plane ready`), or whole (`Up to date`). */
const STATE = /(?:^|[\s-])(up[\s-]to[\s-]date|ready|healthy|valid|active|\w+(?:ed|able))$/i

const pascal = (s: string) => s.split(/[\s-]+/).map((w) => w[0].toUpperCase() + w.slice(1)).join("")

/** The word for the state a column's header names: `Resolved` of `Refs resolved`. None where it names none (`Default`), or one True of which is no good news (`Paused`). */
export function stateOf(header: string): string | undefined {
  const h = header.trim()
  const m = UNWELL.test(h) ? null : STATE.exec(h)
  return m ? pascal(m[1]) : undefined
}

/**
 * What a True or a False reads as under a header that names a state, as
 * Kubernetes' own statuses say it: `Ready`, `NotReady`. Undefined for any
 * other value, or where the header names none.
 */
export function stateWord(header: string, value: unknown): string | undefined {
  const text = String(value ?? "").toLowerCase()
  if (text !== "true" && text !== "false") return undefined
  const state = stateOf(header)
  return state && (text === "true" ? state : `Not${state}`)
}
