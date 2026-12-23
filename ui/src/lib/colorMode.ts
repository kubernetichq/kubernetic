// Light or dark, as the user last picked it in the user menu: remembered per
// browser. Dark until they pick, as in Storybook. And the CSS of the Theme
// last applied, so a page starts in its colors rather than turning to them
// once the Themes are read.

import { embedded } from "@/lib/frame"

const STORAGE_KEY = "idp.colorMode"

/** Whether the app starts dark: unless the user last picked light. */
export function startsDark(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "light"
  } catch {
    return true
  }
}

/** Remembers the user's pick. Not in a box on another page: its `theme` option says which. */
export function rememberDark(dark: boolean) {
  if (embedded()) return
  try {
    localStorage.setItem(STORAGE_KEY, dark ? "dark" : "light")
  } catch {
    // Storage unavailable: the pick lasts for this session only.
  }
}

const THEME_KEY = "idp.themeCss"
/** The style element of the remembered Theme, until the Themes are read. */
const REMEMBERED = "style[data-remembered-theme]"

/** Starts the page in the colors it last had. */
export function applyRememberedTheme() {
  if (embedded()) return
  try {
    const css = localStorage.getItem(THEME_KEY)
    if (!css) return
    const el = document.createElement("style")
    el.dataset.rememberedTheme = ""
    el.textContent = css
    document.head.appendChild(el)
  } catch {
    // Storage unavailable: the default colors, until the Themes are read.
  }
}

/** The Themes are read: remembers the CSS of the one applied, or that none is, and drops what the page started with. */
export function rememberTheme(css: string | undefined) {
  if (embedded()) return
  document.querySelector(REMEMBERED)?.remove()
  try {
    if (css) localStorage.setItem(THEME_KEY, css)
    else localStorage.removeItem(THEME_KEY)
  } catch {
    // Storage unavailable: the next page starts in the default colors.
  }
}
