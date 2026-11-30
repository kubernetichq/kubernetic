// Turns a Theme CR into CSS variables: its action color, and its surfaces
// (background, cards, text, borders), each preset tinting them its own way.
// Surfaces keep the neutral scale's lightness, so contrast holds in light and
// dark mode whatever the tint; only hue and chroma change.

import { THEME_PRESETS, type ThemeColors, type ThemePreset, type ThemeSpec } from "@/api/idp"
import { themeSelector } from "@/lib/frame"

export type ColorMode = "light" | "dark"
type Action = Required<Pick<ThemeColors, "primary" | "primaryForeground">>
export type ResolvedColors = Required<ThemeColors>

const WHITE = "oklch(0.985 0 0)"
const BLACK = "oklch(0.205 0 0)"

/** How a preset tints its surfaces in one mode: a hue, and how much of it (OKLCH chroma). */
interface Tint {
  hue: number
  chroma: number
}

interface Preset {
  light: Action
  dark: Action
  tint: Record<ColorMode, Tint>
}

const tint = (hue: number, light: number, dark: number): Record<ColorMode, Tint> => ({
  light: { hue, chroma: light },
  dark: { hue, chroma: dark },
})

// Action colors: Tailwind's scale, a 600/700 step on light backgrounds, a lighter step on dark.
// Tints: barely there in light mode (paper, sand, mist), deeper in dark (navy, plum, forest).
export const PRESETS: Record<ThemePreset, Preset> = {
  neutral: {
    light: { primary: "oklch(0.205 0 0)", primaryForeground: WHITE },
    dark: { primary: "oklch(0.922 0 0)", primaryForeground: BLACK },
    tint: tint(0, 0, 0),
  },
  indigo: {
    light: { primary: "oklch(0.511 0.262 276.966)", primaryForeground: WHITE },
    dark: { primary: "oklch(0.585 0.233 277.117)", primaryForeground: WHITE },
    tint: tint(277, 0.006, 0.012),
  },
  blue: {
    light: { primary: "oklch(0.546 0.245 262.881)", primaryForeground: WHITE },
    dark: { primary: "oklch(0.623 0.214 259.815)", primaryForeground: WHITE },
    tint: tint(250, 0.014, 0.032),
  },
  violet: {
    light: { primary: "oklch(0.541 0.281 293.009)", primaryForeground: WHITE },
    dark: { primary: "oklch(0.606 0.25 292.717)", primaryForeground: WHITE },
    tint: tint(300, 0.014, 0.03),
  },
  teal: {
    light: { primary: "oklch(0.511 0.096 186.391)", primaryForeground: WHITE },
    dark: { primary: "oklch(0.704 0.14 182.503)", primaryForeground: BLACK },
    tint: tint(195, 0.012, 0.024),
  },
  green: {
    light: { primary: "oklch(0.527 0.154 150.069)", primaryForeground: WHITE },
    dark: { primary: "oklch(0.723 0.219 149.579)", primaryForeground: BLACK },
    tint: tint(145, 0.012, 0.022),
  },
  orange: {
    light: { primary: "oklch(0.646 0.222 41.116)", primaryForeground: WHITE },
    dark: { primary: "oklch(0.705 0.213 47.604)", primaryForeground: BLACK },
    tint: tint(70, 0.02, 0.014),
  },
  rose: {
    light: { primary: "oklch(0.586 0.253 17.585)", primaryForeground: WHITE },
    dark: { primary: "oklch(0.645 0.246 16.439)", primaryForeground: WHITE },
    tint: tint(12, 0.012, 0.022),
  },
}

/** Used when no Theme is readable. Its action colors match the defaults in `index.css`. */
export const FALLBACK_PRESET: ThemePreset = "indigo"

/** The colors a Theme can set per mode, in `spec.light`/`spec.dark`. */
export const THEME_COLOR_KEYS = ["primary", "primaryForeground", "background", "card", "foreground", "muted", "mutedForeground", "border"] as const

const LENGTH = /^\d*\.?\d+(rem|px|em)$/

export const isCssColor = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && CSS.supports("color", v)

/** Problems with a Theme spec, as `field: message`. Empty when valid. */
export function validateTheme(spec: Partial<ThemeSpec> | undefined): string[] {
  if (!spec || typeof spec !== "object") return ["spec: Required value"]
  const errs: string[] = []
  if (!spec.displayName) errs.push("spec.displayName: Required value")
  for (const field of ["preset", "surfaces"] as const) {
    const v = spec[field]
    if (v !== undefined && !THEME_PRESETS.includes(v)) {
      errs.push(`spec.${field}: Unsupported value: ${JSON.stringify(v)}: supported values: ${THEME_PRESETS.map((p) => `"${p}"`).join(", ")}`)
    }
  }
  for (const mode of ["light", "dark"] as const) {
    for (const key of THEME_COLOR_KEYS) {
      const v = spec[mode]?.[key]
      if (v !== undefined && !isCssColor(v)) errs.push(`spec.${mode}.${key}: Invalid value: ${JSON.stringify(v)}: must be a CSS color`)
    }
  }
  if (spec.radius !== undefined && !LENGTH.test(String(spec.radius))) {
    errs.push(`spec.radius: Invalid value: ${JSON.stringify(spec.radius)}: must be a CSS length in rem, px or em`)
  }
  if (spec.default !== undefined && typeof spec.default !== "boolean") errs.push("spec.default: Invalid value: must be a boolean")
  return errs
}

let probe: CanvasRenderingContext2D | null | undefined

/** Near-white or near-black, whichever contrasts more with `color` (WCAG relative luminance). */
export function readableOn(color: string): string {
  probe ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true })
  if (!probe) return WHITE
  probe.clearRect(0, 0, 1, 1)
  probe.fillStyle = color
  probe.fillRect(0, 0, 1, 1)
  const [r, g, b] = [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return 1.05 / (lum + 0.05) >= (lum + 0.05) / 0.05 ? WHITE : BLACK
}

const oklch = (l: number, c: number, h: number) => (c > 0 ? `oklch(${l} ${+c.toFixed(4)} ${h})` : `oklch(${l} 0 0)`)

type Surfaces = Omit<ResolvedColors, keyof Action>

/**
 * A preset's surfaces in one mode: the neutral scale's lightness (`index.css`'s
 * defaults, exactly, for an untinted one), with the tint's hue at a chroma
 * scaled per role: text carries little of it, secondary text and borders more.
 */
function presetSurfaces(mode: ColorMode, { hue, chroma: c }: Tint): Surfaces {
  if (mode === "light") {
    return {
      background: oklch(0.952, c, hue),
      // A tinted page's card is paper, not pure white.
      card: c > 0 ? oklch(0.993, c * 0.3, hue) : "oklch(1 0 0)",
      foreground: oklch(0.145, c * 0.8, hue),
      muted: oklch(0.955, c * 0.9, hue),
      mutedForeground: oklch(0.556, c * 2, hue),
      border: oklch(0.922, c * 1.3, hue),
    }
  }
  return {
    background: oklch(0.16, c, hue),
    card: oklch(0.235, c * 1.05, hue),
    foreground: oklch(0.985, c * 0.15, hue),
    muted: oklch(0.285, c, hue),
    mutedForeground: oklch(0.708, c * 0.9, hue),
    // Translucent, so it reads on the background and the card alike.
    border: c > 0 ? `oklch(0.9 ${+(c * 2).toFixed(4)} ${hue} / 12%)` : "oklch(1 0 0 / 10%)",
  }
}

/** The resolved colors of a theme in one mode: the preset's, then the Theme's own. */
export function themeColors(spec: ThemeSpec | undefined, mode: ColorMode): ResolvedColors {
  const preset = PRESETS[spec?.preset ?? FALLBACK_PRESET]
  const surfaces = presetSurfaces(mode, PRESETS[spec?.surfaces ?? spec?.preset ?? FALLBACK_PRESET].tint[mode])
  const custom = spec?.[mode] ?? {}
  const set = (k: keyof Surfaces) => custom[k] || surfaces[k]
  const primary = custom.primary || preset[mode].primary
  return {
    primary,
    primaryForeground: custom.primaryForeground || (custom.primary ? readableOn(custom.primary) : preset[mode].primaryForeground),
    background: set("background"),
    card: set("card"),
    foreground: set("foreground"),
    muted: set("muted"),
    mutedForeground: set("mutedForeground"),
    border: set("border"),
  }
}

/** The page's surface, between what is behind it and the cards on it (`index.css`'s three steps). */
export const page = (c: Pick<ResolvedColors, "background" | "card">) => `color-mix(in oklch, ${c.background}, ${c.card})`

function vars(c: ResolvedColors, mode: ColorMode) {
  // Inputs' outlines: the border, a little stronger where it is translucent (dark mode's).
  const input = c.border.replace(/\/\s*[\d.]+%\s*\)$/, "/ 15%)")
  return {
    "--primary": c.primary,
    "--primary-foreground": c.primaryForeground,
    "--ring": c.primary,
    "--background": c.background,
    "--foreground": c.foreground,
    "--card": c.card,
    "--card-foreground": c.foreground,
    "--popover": c.card,
    "--popover-foreground": c.foreground,
    "--secondary": c.muted,
    "--secondary-foreground": c.foreground,
    "--muted": c.muted,
    "--muted-foreground": c.mutedForeground,
    "--accent": c.muted,
    "--accent-foreground": c.foreground,
    "--border": c.border,
    "--input": input,
    // The page (AppShell's card, the details panel): halfway from the background to the cards on it, so
    // the three stack a step apart whatever a Theme sets. The sidebar sets it to the background on itself (AppSidebar).
    "--sidebar": page(c),
    "--sidebar-foreground": c.foreground,
    "--sidebar-primary": c.primary,
    "--sidebar-primary-foreground": c.primaryForeground,
    // The hovered entry, on the background: a step toward the text, whatever the background is.
    "--sidebar-accent": `color-mix(in oklch, ${c.background}, ${c.foreground} ${mode === "light" ? 3.7 : 11.6}%)`,
    "--sidebar-accent-foreground": c.foreground,
    "--sidebar-border": c.border,
    "--sidebar-ring": c.primary,
  }
}

const declarations = (v: Record<string, string>) =>
  Object.entries(v)
    .map(([k, val]) => `${k}: ${val};`)
    .join(" ")

/** A stylesheet applying the theme to `root` (the page's, or the embedded app's). */
export function themeCss(spec: ThemeSpec | undefined, root = themeSelector()): string {
  const radius = spec?.radius ? ` --radius: ${spec.radius};` : ""
  return `${root} { ${declarations(vars(themeColors(spec, "light"), "light"))}${radius} }\n${root}.dark { ${declarations(vars(themeColors(spec, "dark"), "dark"))} }`
}
