// Writes public/favicon.svg: the Kubernetic mark's sprite at 16 x 16, black on a
// light browser and white on a dark one. Run with `pnpm favicon` after changing
// the mark (src/lib/kuberneticSprite.ts).
import { writeFileSync } from "node:fs"
import { kuberneticRuns } from "../src/lib/kuberneticSprite.ts"

const n = 16
const d = kuberneticRuns(n)
  .map((r) => `M${r.x} ${r.y}h${r.w}v1h-${r.w}z`)
  .join("")
const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges">` +
  `<style>path{fill:#000}@media (prefers-color-scheme:dark){path{fill:#fff}}</style>` +
  `<path d="${d}"/></svg>\n`
writeFileSync(new URL("../public/favicon.svg", import.meta.url), svg)
console.log(`public/favicon.svg: ${svg.length} bytes`)
