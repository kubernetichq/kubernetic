/**
 * The update notice's state, per browser: the version whose notice the user
 * closed, so the sidebar says nothing more of it (the user menu and About
 * still do), until a newer one is out.
 */
const STORAGE_KEY = "idp.update.dismissed"

/** How a Portal edition installation is upgraded: the README's steps, until the docs have them. */
export const UPGRADE_URL = "https://github.com/kubernetichq/kubernetic#upgrading"

export function dismissedUpdate(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

export function dismissUpdate(version: string) {
  try {
    localStorage.setItem(STORAGE_KEY, version)
  } catch {
    // Storage refused (a private window): the notice comes back next time.
  }
}
