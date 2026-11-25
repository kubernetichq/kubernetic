import type { ThemeSpec } from "@/api/idp"
import { cn } from "@/lib/utils"
import { themeColors } from "@/lib/theme"

/**
 * A theme in light (top left) and dark (bottom right) mode: its background,
 * with its primary color as a dot in the middle.
 */
export function ThemeSwatch({ spec, className }: { spec: ThemeSpec | undefined; className?: string }) {
  const light = themeColors(spec, "light")
  const dark = themeColors(spec, "dark")
  const split = (a: string, b: string) => `linear-gradient(135deg, ${a} 50%, ${b} 50%)`
  return (
    <span
      aria-hidden
      className={cn("relative inline-flex size-4 shrink-0 items-center justify-center rounded-full ring-1 ring-border", className)}
      style={{ background: split(light.background, dark.background) }}
    >
      <span className="size-1/2 rounded-full" style={{ background: split(light.primary, dark.primary) }} />
    </span>
  )
}
