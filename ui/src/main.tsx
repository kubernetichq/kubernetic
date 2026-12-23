import { StrictMode, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import "./index.css"
import { setBackend } from "./api/client"
import { takeOver } from "./api/windowHandover"
import { applyRememberedTheme, startsDark } from "./lib/colorMode"
import { openLinksInBrowser, resizeFromEdges, startUnseen } from "./lib/desktopWindow"
import { scrollInBox } from "./lib/frame"

// Dark by default, as in Storybook, until the user picks light.
document.documentElement.classList.toggle("dark", startsDark())
applyRememberedTheme()
openLinksInBrowser()
scrollInBox()
resizeFromEdges()

/**
 * `vite --mode demo` runs on the in-memory fake with its persona switcher; any
 * other mode talks to the real backend. The mode is fixed at build time, so the
 * fake and its seed stay out of the standalone bundle.
 */
async function boot(): Promise<ReactNode> {
  if (import.meta.env.MODE === "demo") {
    const [{ fakeServer }, { App }] = await Promise.all([import("./api/fake/server"), import("./app/App")])
    setBackend(fakeServer)
    return <App history="browser" />
  }
  const [handed, { httpBackend }, { StandaloneApp }] = await Promise.all([takeOver(), import("./api/http"), import("./app/StandaloneApp")])
  setBackend(httpBackend)
  if (handed) startUnseen()
  return <StandaloneApp handed={handed} />
}

boot().then((app) => createRoot(document.getElementById("root")!).render(<StrictMode>{app}</StrictMode>))
