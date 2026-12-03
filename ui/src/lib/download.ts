import { portalContainer } from "./frame"
import { saveInApp } from "./desktopWindow"

/**
 * Saves `content` as a file named `name`: a download in a browser, the
 * app's save dialog in the desktop app (`saveInApp`), whose webview
 * downloads nothing.
 */
export function download(name: string, content: string, type: string) {
  if (saveInApp(name, content)) return
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement("a")
  a.href = url
  a.download = name
  // Mounted in a box on another page, the link goes in the box: the page is not the app's.
  ;(portalContainer() ?? document.body).appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

/** A name a file can have: what isn't a letter, digit, dot or dash becomes a dash. */
export const fileName = (...parts: (string | undefined)[]) =>
  parts
    .filter(Boolean)
    .join("-")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "table"
