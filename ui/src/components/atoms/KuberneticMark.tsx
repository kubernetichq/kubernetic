import { useId } from "react"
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

const layer = (i: number) => `translate(${STEP.x * i} ${STEP.y * i})`

/**
 * The Kubernetic mark, "dither steps, outlined": three outlined cards rising
 * from bottom-left to top-right, the back two filled with 25% and 50% ordered
 * dither and the front one solid, in currentColor on a transparent ground. An
 * empty `title` marks it decorative, for when the name is written beside it.
 * One dither dot is `dot` CSS pixels (1px per 32px of mark by default), so the
 * dots stay sharp at every size; the outline is never thinner than 1px.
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

  // A card's visible part: itself and its outline, less the cards in front of it and the gap around them.
  const visible = (i: number) => (
    <mask id={`${id}-m${i}`} maskUnits="userSpaceOnUse" x={BOX.x} y={BOX.y} width={BOX.size} height={BOX.size}>
      <path d={CARD} transform={layer(i)} fill="white" stroke="white" strokeWidth={line} />
      {Array.from({ length: i }, (_, up) => (
        <path key={up} d={CARD} transform={layer(up)} fill="black" stroke="black" strokeWidth={GAP * 2} strokeLinejoin="round" />
      ))}
    </mask>
  )
  const dithered = (i: number, pattern: string) => (
    <g mask={`url(#${id}-m${i})`}>
      <rect x={BOX.x} y={BOX.y} width={BOX.size} height={BOX.size} fill={`url(#${id}-${pattern})`} />
      <path d={CARD} transform={layer(i)} fill="none" stroke="currentColor" strokeWidth={line} />
    </g>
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
        <pattern id={`${id}-d25`} x={BOX.x} y={BOX.y} width={cell * 2} height={cell * 2} patternUnits="userSpaceOnUse">
          <rect width={cell} height={cell} fill="currentColor" shapeRendering="crispEdges" />
        </pattern>
        <pattern id={`${id}-d50`} x={BOX.x} y={BOX.y} width={cell * 2} height={cell * 2} patternUnits="userSpaceOnUse">
          <rect width={cell} height={cell} fill="currentColor" shapeRendering="crispEdges" />
          <rect x={cell} y={cell} width={cell} height={cell} fill="currentColor" shapeRendering="crispEdges" />
        </pattern>
        {visible(2)}
        {visible(1)}
      </defs>
      {dithered(2, "d25")}
      {dithered(1, "d50")}
      <path d={CARD} fill="currentColor" stroke="currentColor" strokeWidth={line} />
    </svg>
  )
}
