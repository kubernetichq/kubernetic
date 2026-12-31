// Cron expressions as Kubernetes' controllers read them (robfig/cron's
// standard five fields and `@daily`, `@every 6h`): whether one is valid, what
// it says in words, and when it next runs. In UTC, where controllers run
// unless told otherwise, or in the zone it names or is given.

const ALIASES: Record<string, string> = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
}
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

interface FieldRange {
  name: string
  min: number
  max: number
  /** Names a value may be given by, from `min`: `JAN`, `SUN`. */
  names?: string[]
}
const FIELDS: FieldRange[] = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of the month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12, names: MONTHS.map((m) => m.slice(0, 3).toUpperCase()) },
  { name: "day of the week", min: 0, max: 6, names: DAYS.map((d) => d.slice(0, 3).toUpperCase()) },
]

interface Cron {
  /** The five fields as written, an alias spelled out. */
  fields: string[]
  /** The values each allows. */
  allowed: Set<number>[]
  /** The zone it names, if any. */
  zone?: string
}

const EVERY = /^@every\s+((?:\d+(?:\.\d+)?(?:h|m|s|ms))+)$/

/** The values a field allows, or why it can't be read. */
function readField(text: string, range: FieldRange): Set<number> | string {
  const out = new Set<number>()
  const valueOf = (s: string) => {
    const named = range.names?.indexOf(s.toUpperCase()) ?? -1
    return named >= 0 ? named + range.min : /^\d+$/.test(s) ? Number(s) : NaN
  }
  for (const part of text.split(",")) {
    const [span, step, ...rest] = part.split("/")
    const every = step === undefined ? 1 : Number(step)
    if (rest.length || !span || !Number.isInteger(every) || every < 1) return `“${part}” isn't a ${range.name}.`
    const [a, b, ...more] = span.split("-")
    const all = span === "*" || span === "?"
    const from = all ? range.min : valueOf(a)
    // `5/15` runs on to the end, as `5-59/15` does.
    const to = all ? range.max : b !== undefined ? valueOf(b) : step !== undefined ? range.max : from
    if (more.length || Number.isNaN(from) || Number.isNaN(to)) return `“${part}” isn't a ${range.name}.`
    if (from < range.min || to > range.max) return `A ${range.name} is ${range.min} to ${range.max}: “${part}” isn't.`
    if (from > to) return `“${part}” ends before it starts.`
    for (let v = from; v <= to; v += every) out.add(v)
  }
  return out
}

/** The expression read, or why it can't be. `@every` is neither: it has no fields. */
function read(expression: string): Cron | string {
  const [, zone, rest] = /^(?:CRON_TZ|TZ)=(\S+)\s+(.*)$/.exec(expression.trim()) ?? [undefined, undefined, expression.trim()]
  const fields = (ALIASES[rest] ?? rest).split(/\s+/).filter(Boolean)
  if (rest.startsWith("@") && !ALIASES[rest]) return `${rest} isn't one of ${Object.keys(ALIASES).join(", ")} or @every 6h.`
  if (fields.length !== 5) return `It takes five fields (minute, hour, day, month, weekday), not ${fields.length}.`
  const allowed: Set<number>[] = []
  for (const [i, f] of fields.entries()) {
    const values = readField(f, FIELDS[i])
    if (typeof values === "string") return values
    allowed.push(values)
  }
  return { fields, allowed, zone }
}

/** Why a controller won't take the expression, if it won't. */
export function cronError(expression: string): string | undefined {
  if (EVERY.test(expression.trim())) return undefined
  const cron = read(expression)
  return typeof cron === "string" ? cron : undefined
}

const DAY_MS = 86_400_000

/** What a clock in `zone` shows at `at`, as if it were UTC's. */
function wallClock(at: number, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(at)
  const of = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return Date.UTC(of("year"), of("month") - 1, of("day"), of("hour"), of("minute"), of("second"))
}

/** When a clock in `zone` shows `wall`; undefined for a time it skips, as the clocks go forward. */
function atWallClock(wall: number, zone: string): number | undefined {
  let at = wall
  for (let i = 0; i < 2; i++) at += wall - wallClock(at, zone)
  return wallClock(at, zone) === wall ? at : undefined
}

/** When it next runs after `from` (ms since the epoch), in `zone` unless it names its own; undefined where that can't be told: not valid, a zone nobody knows, `@every` (it counts from the last run), or never. */
export function nextRun(expression: string, from = Date.now(), zone?: string): number | undefined {
  const cron = read(expression)
  if (typeof cron === "string") return undefined
  const inZone = cron.zone ?? zone
  if (!inZone || /^(Etc\/)?UTC$/i.test(inZone)) return nextOf(cron, from)
  try {
    let wall: number | undefined = wallClock(from, inZone)
    // A time the clocks skip isn't run at: the one after it is.
    for (let i = 0; i < 100 && wall !== undefined; i++) {
      wall = nextOf(cron, wall)
      const at = wall === undefined ? undefined : atWallClock(wall, inZone)
      if (at !== undefined) return at
    }
  } catch {
    // No zone of that name.
  }
}

function nextOf(cron: Cron, from: number): number | undefined {
  const [minutes, hours, days, months, weekdays] = cron.allowed
  // Both days given, either will do; one left open (`*`, `*/2`), both must hold.
  const open = (i: number) => /^[*?]/.test(cron.fields[i])
  const either = !open(2) && !open(4)
  const times = [...hours].sort((a, b) => a - b).flatMap((h) => [...minutes].sort((a, b) => a - b).map((m) => (h * 60 + m) * 60_000))
  const today = Math.floor(from / DAY_MS) * DAY_MS
  // Four years and a day hold a 29th of February.
  for (let day = today; day <= today + 1_462 * DAY_MS; day += DAY_MS) {
    const d = new Date(day)
    if (!months.has(d.getUTCMonth() + 1)) continue
    const inMonth = days.has(d.getUTCDate())
    const inWeek = weekdays.has(d.getUTCDay())
    if (either ? !inMonth && !inWeek : !inMonth || !inWeek) continue
    const at = times.find((t) => day + t > from)
    if (at !== undefined) return day + at
  }
}

const two = (n: number) => String(n).padStart(2, "0")
const list = (items: string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`)

/** What it says in words: "Every day at 01:00", "Every 6 hours"; undefined for one with no short way to say it. `inZone`: the time zone it is in, unless it names its own. */
export function cronText(expression: string, inZone?: string): string | undefined {
  const every = EVERY.exec(expression.trim())
  if (every) return `Every ${every[1]}, from when it last ran`
  const cron = read(expression)
  if (typeof cron === "string") return undefined
  const [minute, hour, day, month, weekday] = cron.fields
  const [minutes, hours, days, , weekdays] = cron.allowed
  // A step that doesn't divide the hour or the day starts over with it: it isn't "every 7 minutes".
  const stepOf = (f: string, of: number) => {
    const step = Number(/^\*\/(\d+)$/.exec(f)?.[1])
    return step > 1 && of % step === 0 ? step : undefined
  }
  const anyDate = day === "*" && month === "*" && weekday === "*"
  const named = cron.zone ?? inZone
  const zone = named ? `, ${named} time` : ""
  if (anyDate && hour === "*") {
    if (minute === "*") return "Every minute"
    if (stepOf(minute, 60)) return `Every ${stepOf(minute, 60)} minutes`
    if (minutes.size === 1) return minute === "0" ? "Every hour" : `Every hour, ${minute} minutes past`
  }
  if (anyDate && stepOf(hour, 24) && minutes.size === 1) return `Every ${stepOf(hour, 24)} hours${minute === "0" ? "" : `, ${minute} minutes past`}${zone}`
  if (minutes.size !== 1 || hours.size > 4) return undefined
  const at = `at ${list([...hours].sort((a, b) => a - b).map((h) => `${two(h)}:${two([...minutes][0])}`))}${zone}`
  if (month !== "*") return undefined
  if (day === "*" && weekday === "*") return `Every day ${at}`
  if (day === "*" && !weekday.includes("/")) {
    const names = [...weekdays].sort((a, b) => a - b)
    if (names.join() === "1,2,3,4,5") return `Every weekday ${at}`
    return `Every ${list(names.map((d) => DAYS[d]))} ${at}`
  }
  if (weekday === "*" && days.size === 1) return `On day ${[...days][0]} of every month ${at}`
  return undefined
}
