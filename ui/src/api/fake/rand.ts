/** Deterministic PRNG so the fake fleet looks the same on every load. */
export function rng(seed: string) {
  let h = 1779033703 ^ seed.length
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  let a = h >>> 0
  const next = () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)],
    hash: (len: number) => {
      const chars = "bcdfghjklmnpqrstvwxz2456789"
      let s = ""
      for (let i = 0; i < len; i++) s += chars[Math.floor(next() * chars.length)]
      return s
    },
  }
}

export type Rng = ReturnType<typeof rng>

let uidCounter = 0
export function uid(r: Rng): string {
  uidCounter++
  const hex = () => Math.floor(r.next() * 0xffff).toString(16).padStart(4, "0")
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-a${hex().slice(1)}-${hex()}${hex()}${(uidCounter % 0xffff).toString(16).padStart(4, "0")}`
}

export function ago(ms: number): string {
  return new Date(Date.now() - ms).toISOString()
}

export const MIN = 60_000
export const HOUR = 60 * MIN
export const DAY = 24 * HOUR
