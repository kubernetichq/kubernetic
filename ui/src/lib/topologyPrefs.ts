const STORAGE_KEY = "idp.topology"

/**
 * Whether the viewer last looked at a type's topology as its whole hierarchy
 * (true) or from the object down (false), by `<group>/<Kind>`, per browser.
 * Unset: the widget's `climb` says.
 */
type Prefs = Record<string, boolean>

function stored(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}")
    return v && typeof v === "object" && !Array.isArray(v) ? v : {}
  } catch {
    return {}
  }
}

export function storedClimb(type: string): boolean | undefined {
  const v = stored()[type]
  return typeof v === "boolean" ? v : undefined
}

export function storeClimb(type: string, climb: boolean) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...stored(), [type]: climb }))
  } catch {
    // Without storage the pick lasts while the page is open.
  }
}
