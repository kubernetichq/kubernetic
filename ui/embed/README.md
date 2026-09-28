# @harbur/kubernetic-portal-demo

Kubernetic Portal's demo, on its in-memory fake backend, as a package another
page imports and mounts into a box: no iframe, no server. It brings its own
React and its own stylesheet, scoped to the box, so the page's React version
and CSS don't matter and neither page styles the other.

Built from `ui/src/embed.tsx` by `pnpm build:embed` (`ui/vite.embed.config.ts`),
and published to GitHub Packages on every `v*` tag, versioned as the tag.

## Install

GitHub Packages' npm registry needs a token even for public packages
(`read:packages`). In the importing repo's `.npmrc`:

```
@harbur:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
```

```sh
npm install @harbur/kubernetic-portal-demo
```

## Use

```tsx
import { useEffect, useRef } from "react"
import type { Demo } from "@harbur/kubernetic-portal-demo"

export function PortalDemo() {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let demo: Demo | undefined
    let cancelled = false
    // Imported on the client only: the module touches the DOM when mounted.
    import("@harbur/kubernetic-portal-demo").then(({ mount }) => {
      if (!cancelled && box.current) demo = mount(box.current, { path: "/" })
    })
    return () => {
      cancelled = true
      demo?.unmount()
    }
  }, [])
  return <div ref={box} style={{ height: 720 }} />
}
```

`mount(box, { path, user, theme, zoom })` returns the demo (`zoom: 0.8` draws
it at 80%, to fit more of the app in the box):
`demo.navigate(path, { user, press })` opens a screen in it, as a persona, and
can press one of its shortcuts once it's up (`t`, a terminal; `mod+k`, the
command palette): the page's own tabs for features, say. `demo.unmount()`
removes it.

- **The box is the app's screen.** Give it a height (720px if it has none).
  The sidebar, dialogs, sheets, menus and toasts are placed in it, as they
  would be in the window.
- **It takes the scroll wheel and keyboard once clicked.** Until then, the
  wheel over it scrolls the page (a hint says to click), and the page keeps
  its keys. Clicking outside gives both back. `data-active` on the box says
  which it is. Keyboard shortcuts (C, N, ⌘K, …) are the demo's while the
  focus is in it.
- **The URL and title stay the page's.** The demo navigates in memory.
- One demo per page.

Try it locally: `pnpm build:embed`, then serve `ui/embed/` (for example
`python3 -m http.server -d ui/embed`) and open `/example/`.
