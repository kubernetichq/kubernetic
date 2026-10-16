// Light or dark, as the user last picked it in the user menu: remembered per
// browser. Dark until they pick, as in Storybook.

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
