import { useEffect, useState } from "react"
import { themeRoot } from "@/lib/frame"

/** Whether the `dark` class is on the theme root (<html>), updated as it is toggled. */
export function useDarkMode() {
  const [dark, setDark] = useState(() => typeof document !== "undefined" && themeRoot().classList.contains("dark"))
  useEffect(() => {
    const el = themeRoot()
    const obs = new MutationObserver(() => setDark(el.classList.contains("dark")))
    obs.observe(el, { attributes: true, attributeFilter: ["class"] })
    return () => obs.disconnect()
  }, [])
  return dark
}
