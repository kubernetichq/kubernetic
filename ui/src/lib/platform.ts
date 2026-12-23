/** Whether the keyboard is Apple's: its shortcuts are ⌘'s, where others' are Ctrl's. */
export const APPLE = typeof navigator !== "undefined" && /mac|iphone|ipad/i.test((navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || navigator.userAgent)

/** A shortcut with the platform's modifier, as a key cap says it: `⌘K`, or `Ctrl+K` (`⌘⇧T`, or `Ctrl+Shift+T`). */
export const modKey = (key: string) => (APPLE ? `⌘${key}` : `Ctrl+${key.replace("⇧", "Shift+")}`)

/** A shortcut with Control, as a key cap says it: `⌃⇥`, or `Ctrl+Tab`. */
export const ctrlKey = (key: string) => (APPLE ? `⌃${key}` : `Ctrl+${key.replace("⇧", "Shift+").replace("⇥", "Tab")}`)

/** The platform's modifier as `KeyboardEvent.key` names it, pressed alone. */
export const MOD_KEY = APPLE ? "Meta" : "Control"

/** Whether an event has the platform's modifier held, and not the other: ⌘ without ⌃ on a Mac, Ctrl without ⊞ elsewhere. */
export const modHeld = (e: { metaKey: boolean; ctrlKey: boolean }) => (APPLE ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)

/** The platform's modifier by itself: `⌘`, or `Ctrl`, as in "⌘-click". */
export const MOD = APPLE ? "⌘" : "Ctrl"
