import { useEffect, useReducer, useRef } from "react"
import { formatAge } from "@/lib/k8s"

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** A time relative to `now` as `formatAge` prints it: "3s" for the past, "in 4d" for what is to come. */
export function ageText(t: number, now: number): string {
  return t > now + SECOND ? `in ${formatAge(new Date(2 * now - t).toISOString(), now)}` : formatAge(new Date(t).toISOString(), now)
}

/** What `formatAge` counts a span of `ms` in: seconds, minutes while it prints them ("9h59m"), hours, then days. */
const unitOf = (ms: number) => (ms < MINUTE ? SECOND : ms < 10 * HOUR ? MINUTE : ms < DAY ? HOUR : DAY)

/** When `ageText(t, …)` next reads differently than it does at `now`. */
export function nextAgeChange(t: number, now: number): number {
  const d = now - t
  if (d >= 0) return now + unitOf(d) - (d % unitOf(d))
  // A second ahead or less reads "0s" until it is a second old; "in 1s" lasts
  // until then; further ahead counts down.
  if (-d <= SECOND) return t + SECOND
  return -d < 2 * SECOND ? t - SECOND : now + (-d % unitOf(-d)) + 1
}

// Every age on the screen, served by one timer: it runs only while there is
// one and the tab shows, and each tick costs an age a comparison, a render
// only when its text is due to change.
const listeners = new Set<(now: number) => void>()
let timer: ReturnType<typeof setInterval> | undefined

const tick = () => {
  const now = Date.now()
  for (const l of listeners) l(now)
}

function sync() {
  const run = listeners.size > 0 && !document.hidden
  if (run && timer === undefined) timer = setInterval(tick, SECOND)
  else if (!run && timer !== undefined) {
    clearInterval(timer)
    timer = undefined
  }
}

// A hidden tab's ages stand still; they catch up as it shows again.
function onVisibility() {
  sync()
  if (!document.hidden) tick()
}

function onTick(listener: (now: number) => void): () => void {
  if (listeners.size === 0) document.addEventListener("visibilitychange", onVisibility)
  listeners.add(listener)
  sync()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) document.removeEventListener("visibilitychange", onVisibility)
    sync()
  }
}

/**
 * The age of `t` (ms since the epoch), kept current: the component renders
 * again as the text changes (each second under a minute, each minute under ten
 * hours, then by the hour and the day), not each second.
 */
export function useAgeText(t: number | undefined): string | undefined {
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const valid = t !== undefined && !Number.isNaN(t)
  const now = Date.now()
  const shownAt = useRef(now)
  useEffect(() => {
    shownAt.current = now
  })
  useEffect(() => {
    if (!valid) return
    return onTick((at) => {
      if (at >= nextAgeChange(t, shownAt.current)) rerender()
    })
  }, [t, valid])
  return valid ? ageText(t, now) : undefined
}
