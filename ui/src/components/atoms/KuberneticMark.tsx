import { useId } from "react"
import { cn } from "@/lib/utils"

// The front card, drawn on a 1000-unit grid: a near-square card whose left edge
// leans in slightly toward the top. The two behind it are the same shape
// stepped down and to the left.
const CARD =
  "M441.2 636C392.5 636 358.9 600.8 361.2 552.1L376.8 223.9C379.4 170.6 419.8 132 473.2 132L757.2 132C810.6 132 850.1 170.6 851.2 224L858.5 552C859.6 600.7 825.1 636 776.4 636Z"
const STEP = { x: -108.8, y: 116 }
const GAP = 28
// A square box around the three cards, so the mark fills the size it is given.
const BOX = { x: 124, y: 123, size: 754 }
// The back card's dots are half a dither cell wide, so it fades behind the middle one.
const BACK_DOT = 0.5

const layer = (i: number) => `translate(${STEP.x * i} ${STEP.y * i})`

/**
 * The Kubernetic mark: three cards rising from bottom-left to top-right, the
 * back two in 25% and 50% ordered dither (the back card's dots half size, so
 * it fades) and the front one solid, in
 * currentColor on a transparent ground. An empty `title` marks it decorative,
 * for when the name is written beside it. One dither dot is `dot` CSS pixels
 * (1px per 32px of mark by default), so the dots stay sharp at every size.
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
  const cell = (BOX.size / size) * (dot ?? Math.max(1, Math.round(size / 32)))
  const cutout = (above: number[]) =>
    above.map((i) => (
      <path key={i} d={CARD} transform={layer(i)} fill="black" stroke="black" strokeWidth={GAP * 2} strokeLinejoin="round" />
    ))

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
          <rect width={cell * BACK_DOT} height={cell * BACK_DOT} fill="currentColor" shapeRendering="crispEdges" />
        </pattern>
        <pattern id={`${id}-d50`} x={BOX.x} y={BOX.y} width={cell * 2} height={cell * 2} patternUnits="userSpaceOnUse">
          <rect width={cell} height={cell} fill="currentColor" shapeRendering="crispEdges" />
          <rect x={cell} y={cell} width={cell} height={cell} fill="currentColor" shapeRendering="crispEdges" />
        </pattern>
        <mask id={`${id}-back`} maskUnits="userSpaceOnUse" x={BOX.x} y={BOX.y} width={BOX.size} height={BOX.size}>
          <path d={CARD} transform={layer(2)} fill="white" />
          {cutout([1, 0])}
        </mask>
        <mask id={`${id}-mid`} maskUnits="userSpaceOnUse" x={BOX.x} y={BOX.y} width={BOX.size} height={BOX.size}>
          <path d={CARD} transform={layer(1)} fill="white" />
          {cutout([0])}
        </mask>
      </defs>
      <rect x={BOX.x} y={BOX.y} width={BOX.size} height={BOX.size} fill={`url(#${id}-d25)`} mask={`url(#${id}-back)`} />
      <rect x={BOX.x} y={BOX.y} width={BOX.size} height={BOX.size} fill={`url(#${id}-d50)`} mask={`url(#${id}-mid)`} />
      <path d={CARD} fill="currentColor" />
    </svg>
  )
}
