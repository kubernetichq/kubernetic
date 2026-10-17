/** Whether the keyboard is Apple's: its shortcuts are ⌘'s, where others' are Ctrl's. */
const APPLE = typeof navigator !== "undefined" && /mac|iphone|ipad/i.test((navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || navigator.userAgent)

/** A shortcut with the platform's modifier, as a key cap says it: `⌘K`, or `Ctrl+K`. */
export const modKey = (key: string) => (APPLE ? `⌘${key}` : `Ctrl+${key}`)

/** The platform's modifier by itself: `⌘`, or `Ctrl`, as in "⌘-click". */
export const MOD = APPLE ? "⌘" : "Ctrl"
