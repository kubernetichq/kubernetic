// Turns a Theme CR into CSS variables. Only the action colors are themed;
// surfaces stay neutral so every preset works in light and dark mode.

import { THEME_PRESETS, type ThemeColors, type ThemePreset, type ThemeSpec } from "@/api/idp"
import { themeSelector } from "@/lib/frame"

export type ColorMode = "light" | "dark"
type Palette = Record<ColorMode, Required<ThemeColors>>

const WHITE = "oklch(0.985 0 0)"
const BLACK = "oklch(0.205 0 0)"

// Tailwind's scale: a 600/700 step on light backgrounds, a lighter step on dark.
export const PRESETS: Record<ThemePreset, Palette> = {
  neutral: { light: { primary: "oklch(0.205 0 0)", primaryForeground: WHITE }, dark: { primary: "oklch(0.922 0 0)", primaryForeground: BLACK } },
  indigo: { light: { primary: "oklch(0.511 0.262 276.966)", primaryForeground: WHITE }, dark: { primary: "oklch(0.585 0.233 277.117)", primaryForeground: WHITE } },
  blue: { light: { primary: "oklch(0.546 0.245 262.881)", primaryForeground: WHITE }, dark: { primary: "oklch(0.623 0.214 259.815)", primaryForeground: WHITE } },
  violet: { light: { primary: "oklch(0.541 0.281 293.009)", primaryForeground: WHITE }, dark: { primary: "oklch(0.606 0.25 292.717)", primaryForeground: WHITE } },
  teal: { light: { primary: "oklch(0.511 0.096 186.391)", primaryForeground: WHITE }, dark: { primary: "oklch(0.704 0.14 182.503)", primaryForeground: BLACK } },
  green: { light: { primary: "oklch(0.527 0.154 150.069)", primaryForeground: WHITE }, dark: { primary: "oklch(0.723 0.219 149.579)", primaryForeground: BLACK } },
  orange: { light: { primary: "oklch(0.646 0.222 41.116)", primaryForeground: WHITE }, dark: { primary: "oklch(0.705 0.213 47.604)", primaryForeground: BLACK } },
  rose: { light: { primary: "oklch(0.586 0.253 17.585)", primaryForeground: WHITE }, dark: { primary: "oklch(0.645 0.246 16.439)", primaryForeground: WHITE } },
}

/** Used when no Theme is readable. Matches the defaults in `index.css`. */
export const FALLBACK_PRESET: ThemePreset = "indigo"

const LENGTH = /^\d*\.?\d+(rem|px|em)$/

export const isCssColor = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && CSS.supports("color", v)

/** Problems with a Theme spec, as `field: message`. Empty when valid. */
export function validateTheme(spec: Partial<ThemeSpec> | undefined): string[] {
  if (!spec || typeof spec !== "object") return ["spec: Required value"]
  const errs: string[] = []
  if (!spec.displayName) errs.push("spec.displayName: Required value")
  if (spec.preset !== undefined && !THEME_PRESETS.includes(spec.preset)) {
    errs.push(`spec.preset: Unsupported value: ${JSON.stringify(spec.preset)}: supported values: ${THEME_PRESETS.map((p) => `"${p}"`).join(", ")}`)
  }
  for (const mode of ["light", "dark"] as const) {
    for (const key of ["primary", "primaryForeground"] as const) {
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

/** The resolved action colors of a theme in one mode. */
export function themeColors(spec: ThemeSpec | undefined, mode: ColorMode): Required<ThemeColors> {
  const base = PRESETS[spec?.preset ?? FALLBACK_PRESET][mode]
  const custom = spec?.[mode]
  if (!custom?.primary) return { primary: base.primary, primaryForeground: custom?.primaryForeground ?? base.primaryForeground }
  return { primary: custom.primary, primaryForeground: custom.primaryForeground ?? readableOn(custom.primary) }
}

function vars({ primary, primaryForeground }: Required<ThemeColors>) {
  return [
    `--primary: ${primary};`,
    `--primary-foreground: ${primaryForeground};`,
    `--ring: ${primary};`,
    `--sidebar-primary: ${primary};`,
    `--sidebar-primary-foreground: ${primaryForeground};`,
    `--sidebar-ring: ${primary};`,
  ].join(" ")
}

/** A stylesheet applying the theme to `root` (the page's, or the embedded app's). */
export function themeCss(spec: ThemeSpec | undefined, root = themeSelector()): string {
  const radius = spec?.radius ? ` --radius: ${spec.radius};` : ""
  return `${root} { ${vars(themeColors(spec, "light"))}${radius} }\n${root}.dark { ${vars(themeColors(spec, "dark"))} }`
}
