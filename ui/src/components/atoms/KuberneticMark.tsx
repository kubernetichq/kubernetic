import { useId, useMemo } from "react"
import { cn } from "@/lib/utils"

// The front card, drawn on a 1000-unit grid; the two behind it are the same shape
// stepped down and to the left.
const CARD =
  "M449.2 644C395.8 644 363.3 605.8 371.7 553.2L424.6 222.7C433.8 165.5 482.4 124 540.4 124L710.8 124C768.8 124 814.8 165.8 820.3 223.5L851.7 552.4C856.7 605.5 821.8 644 768.4 644Z"
const STEP = { x: -108.8, y: 116 }
// Clear space between a card and the one in front of it, and the outline around each card.
const GAP = 32
const OUTLINE = 14
// A square box around the three cards and their outlines, so the mark fills the size it is given.
const BOX = { x: 108, y: 105, size: 790 }
// The three cards' extent, which the ramp runs across.
const STACK = { x0: 139.6, x1: 860.4, y0: 124, y1: 876 }
// The ramp runs mostly bottom to top (`across` is how much it also runs left to right).
// It starts at 3% coverage and eases in (`curve`), so the lower cards stay sparse and the
// gaps between dots grow toward the bottom; it turns solid halfway up, so a quarter of
// the front card is dithered.
const RAMP = { across: 0.15, from: 0.08, to: 0.5, floor: 0.03, curve: 2.2 }
const BAYER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
]

const layer = (i: number) => `translate(${STEP.x * i} ${STEP.y * i})`

function coverage(x: number, y: number) {
  const t = RAMP.across * ((x - STACK.x0) / (STACK.x1 - STACK.x0)) + (1 - RAMP.across) * ((STACK.y1 - y) / (STACK.y1 - STACK.y0))
  const k = Math.min(1, Math.max(0, (t - RAMP.from) / (RAMP.to - RAMP.from)))
  return RAMP.floor + (1 - RAMP.floor) * k ** RAMP.curve
}

/** The lit dither cells, merged into one rect per run along each row. */
function ditherRuns(cell: number) {
  const n = Math.ceil(BOX.size / cell)
  const runs: { x: number; y: number; w: number }[] = []
  for (let gy = 0; gy < n; gy++) {
    let start = -1
    for (let gx = 0; gx <= n; gx++) {
      const lit = gx < n && coverage(BOX.x + (gx + 0.5) * cell, BOX.y + (gy + 0.5) * cell) > (BAYER[gy % 4][gx % 4] + 0.5) / 16
      if (lit && start < 0) start = gx
      if (!lit && start >= 0) {
        runs.push({ x: start, y: gy, w: gx - start })
        start = -1
      }
    }
  }
  return runs
}

/**
 * The Kubernetic mark, "dither ramp, outlined": three outlined cards rising
 * from bottom-left to top-right, filled by one ordered-dither ramp that fades
 * from solid at the top to sparse at the bottom, in currentColor on a
 * transparent ground. An empty `title` marks it decorative, for when the name
 * is written beside it. One dither dot is `dot` CSS pixels (1px per 32px of
 * mark by default), so the dots stay sharp at every size; the outline is never
 * thinner than 1px.
 */
export function KuberneticMark({
  size = 32,
  dot,
  className,
  title = "Kubernetic",
}: {
  size?: number
  dot?: number
  className?: string
  title?: string
}) {
  const id = useId().replace(/:/g, "")
  const px = BOX.size / size
  const cell = px * (dot ?? Math.max(1, Math.round(size / 32)))
  const line = Math.max(OUTLINE, px)
  const runs = useMemo(() => ditherRuns(cell), [cell])

  // A card's visible part: itself and its outline, less the cards in front of it and the gap around them.
  const visible = (i: number) => (
    <mask key={i} id={`${id}-m${i}`} maskUnits="userSpaceOnUse" x={BOX.x} y={BOX.y} width={BOX.size} height={BOX.size}>
      <path d={CARD} transform={layer(i)} fill="white" stroke="white" strokeWidth={line} />
      {Array.from({ length: i }, (_, up) => (
        <path key={up} d={CARD} transform={layer(up)} fill="black" stroke="black" strokeWidth={GAP * 2} strokeLinejoin="round" />
      ))}
    </mask>
  )

  return (
    <svg
      data-slot="kubernetic-mark"
      width={size}
      height={size}
      // Inline, so containers that size every svg inside them (menu buttons) leave the mark as asked.
      style={{ width: size, height: size }}
      viewBox={`${BOX.x} ${BOX.y} ${BOX.size} ${BOX.size}`}
      className={cn("shrink-0", className)}
      role={title ? "img" : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
    >
      <defs>
        <g id={`${id}-ramp`} fill="currentColor" shapeRendering="crispEdges">
          {runs.map((r) => (
            <rect key={`${r.x}-${r.y}`} x={BOX.x + r.x * cell} y={BOX.y + r.y * cell} width={r.w * cell} height={cell} />
          ))}
        </g>
        {[2, 1, 0].map(visible)}
      </defs>
      {[2, 1, 0].map((i) => (
        <g key={i} mask={`url(#${id}-m${i})`}>
          <use href={`#${id}-ramp`} />
          <path d={CARD} transform={layer(i)} fill="none" stroke="currentColor" strokeWidth={line} />
        </g>
      ))}
    </svg>
  )
}
