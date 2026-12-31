// Kubernetes resource quantities (`250m`, `7860m`, `231456789n`, `15.6Gi`,
// `1e3`), read as plain numbers (cores, bytes) and written for people.

import { getPath } from "./path"

const SUFFIX: Record<string, number> = {
  n: 1e-9,
  u: 1e-6,
  m: 1e-3,
  "": 1,
  k: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  P: 1e15,
  E: 1e18,
  Ki: 2 ** 10,
  Mi: 2 ** 20,
  Gi: 2 ** 30,
  Ti: 2 ** 40,
  Pi: 2 ** 50,
  Ei: 2 ** 60,
}

const QUANTITY = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(n|u|m|k|M|G|T|P|E|Ki|Mi|Gi|Ti|Pi|Ei)?$/

/** A quantity's value in base units (cores, bytes); undefined when it isn't one. */
export function parseQuantity(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined
  if (typeof value !== "string") return undefined
  const m = QUANTITY.exec(value.trim())
  return m ? Number(m[1]) * SUFFIX[m[2] ?? ""] : undefined
}

const BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"]

/** `16106127360` → `15 GiB`: binary units, up to three significant digits. */
export function formatBytes(bytes: number): string {
  let v = Math.abs(bytes)
  let i = 0
  while (v >= 1024 && i < BYTE_UNITS.length - 1) {
    v /= 1024
    i++
  }
  const digits = i === 0 || v >= 100 ? 0 : v >= 10 ? 1 : 2
  return `${bytes < 0 ? "-" : ""}${Number(v.toFixed(digits))} ${BYTE_UNITS[i]}`
}

/** `7.86` → `7.86 cores`, `0.25` → `250m`: millicores below one core, as kubectl writes them. */
export function formatCores(cores: number): string {
  if (Math.abs(cores) < 1) return `${Math.round(cores * 1000)}m`
  return `${Number(cores.toFixed(cores >= 100 ? 0 : 2))} cores`
}

/** `number` is a plain count. */
export type QuantityUnit = "cpu" | "bytes" | "number"

export const formatQuantity = (value: number, unit: QuantityUnit) => (unit === "bytes" ? formatBytes(value) : unit === "cpu" ? formatCores(value) : String(value))

/**
 * The values at `path` in `obj`. `[*]` expands a list, or a map's values:
 * `spec.containers[*].resources.requests.cpu` reads every container's,
 * `status.diskStatus[*].storageAvailable` every disk's, whatever its key.
 */
export function pathValues(obj: unknown, path: string): unknown[] {
  const at = path.indexOf("[*]")
  if (at < 0) return [getPath(obj, path)]
  const list = getPath(obj, path.slice(0, at))
  const rest = path.slice(at + 3).replace(/^\./, "")
  if (!list || typeof list !== "object") return []
  return Object.values(list).flatMap((item) => (rest ? pathValues(item, rest) : [item]))
}

/** A quantity, or the sum of a list of them (a `[*]` path's values); undefined when none is one. */
export function quantityOf(value: unknown): number | undefined {
  if (!Array.isArray(value)) return parseQuantity(value)
  const parsed = value.map(parseQuantity).filter((v) => v !== undefined)
  return parsed.length ? parsed.reduce((a, b) => a + b, 0) : undefined
}

/** Sums the quantities at `path` (which may expand lists with `[*]`) over `objs`; what isn't a quantity counts as zero. */
export function sumQuantities(objs: readonly unknown[], path: string): number {
  return sumAndCount(objs, path).sum
}

/** The sum of the quantities at `path` over `objs`, and how many values were not quantities (e.g. containers setting no limit). */
export function sumAndCount(objs: readonly unknown[], path: string): { sum: number; unset: number } {
  let sum = 0
  let unset = 0
  for (const o of objs) {
    for (const v of pathValues(o, path)) {
      const q = parseQuantity(v)
      if (q === undefined) unset++
      else sum += q
    }
  }
  return { sum, unset }
}
