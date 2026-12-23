import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from "react"
import type { Theme } from "@/api/idp"
import { useThemes } from "@/api/idpHooks"
import type { ClusterObject } from "@/api/types"
import { rememberTheme } from "@/lib/colorMode"
import { themeCss, validateTheme } from "@/lib/theme"

const STORAGE_KEY = "idp.theme"

function stored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

function store(name: string | null) {
  try {
    if (name) localStorage.setItem(STORAGE_KEY, name)
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage unavailable: the pick lasts for this session only.
  }
}

export interface ThemeState {
  /** Valid Theme CRs, default first. */
  themes: ClusterObject<Theme>[]
  /** The applied Theme; undefined while loading or when none is readable (built-in fallback). */
  active?: ClusterObject<Theme>
  /** Pick a Theme by name; `null` returns to the default. */
  select: (name: string | null) => void
}

const ThemeContext = createContext<ThemeState>({ themes: [], select: () => {} })

export function useThemeState() {
  return useContext(ThemeContext)
}

/**
 * Applies the Theme CR the user picked, else the one marked `default`.
 * `name` pins a Theme (stories); otherwise the pick is remembered per browser.
 */
export function ThemeProvider({ name, children }: { name?: string; children: ReactNode }) {
  const { themes: all, isSuccess } = useThemes()
  const [picked, setPicked] = useState<string | null>(() => name ?? stored())

  const themes = useMemo(() => {
    const valid = all.filter((t) => {
      const errs = validateTheme(t.spec)
      if (errs.length) console.warn(`[theme] ignoring Theme "${t.metadata.name}": ${errs.join(", ")}`)
      return !errs.length
    })
    return valid.sort((a, b) => Number(!!b.spec.default) - Number(!!a.spec.default) || a.spec.displayName.localeCompare(b.spec.displayName))
  }, [all])

  const active = themes.find((t) => t.metadata.name === picked) ?? themes.find((t) => t.spec.default)

  // Before the paint, so what the page started with (`applyRememberedTheme`) gives way without a flash.
  useLayoutEffect(() => {
    if (!isSuccess) return
    const css = active && themeCss(active.spec)
    if (!name) rememberTheme(css)
    if (!css) return
    const el = document.createElement("style")
    el.dataset.idpTheme = active.metadata.name
    el.textContent = css
    document.head.appendChild(el)
    return () => el.remove()
  }, [active, isSuccess, name])

  const state = useMemo<ThemeState>(
    () => ({
      themes,
      active,
      select: (n) => {
        setPicked(n)
        store(n)
      },
    }),
    [themes, active],
  )

  return <ThemeContext.Provider value={state}>{children}</ThemeContext.Provider>
}
