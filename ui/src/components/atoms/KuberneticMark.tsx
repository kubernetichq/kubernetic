import { useId } from "react"
import { cn } from "@/lib/utils"

// The front card, drawn on a 1000-unit grid; the two behind it are the same shape
// stepped down and to the left.
const CARD =
  "M449.2 644C395.8 644 363.3 605.8 371.7 553.2L424.6 222.7C433.8 165.5 482.4 124 540.4 124L710.8 124C768.8 124 814.8 165.8 820.3 223.5L851.7 552.4C856.7 605.5 821.8 644 768.4 644Z"
const STEP = { x: -108.8, y: 116 }
const GAP = 28
// A square box around the three cards, so the mark fills the size it is given.
const BOX = { x: 116, y: 115, size: 770 }

const layer = (i: number) => `translate(${STEP.x * i} ${STEP.y * i})`

/**
 * The Kubernetic mark: three cards rising from bottom-left to top-right, the
 * back two in 25% and 50% ordered dither and the front one solid, in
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
          <rect width={cell} height={cell} fill="currentColor" shapeRendering="crispEdges" />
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
