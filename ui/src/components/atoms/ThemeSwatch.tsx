import type { ThemeSpec } from "@/api/idp"
import { cn } from "@/lib/utils"
import { themeColors } from "@/lib/theme"

/** A theme's primary color in light (left) and dark (right) mode. */
export function ThemeSwatch({ spec, className }: { spec: ThemeSpec | undefined; className?: string }) {
  const light = themeColors(spec, "light").primary
  const dark = themeColors(spec, "dark").primary
  return (
    <span
      aria-hidden
      className={cn("inline-block size-4 shrink-0 rounded-full ring-1 ring-border", className)}
      style={{ background: `linear-gradient(135deg, ${light} 50%, ${dark} 50%)` }}
    />
  )
}
