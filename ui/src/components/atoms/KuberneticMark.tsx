import { useMemo } from "react"
import { kuberneticRuns } from "@/lib/kuberneticSprite"
import { cn } from "@/lib/utils"

/**
 * The Kubernetic mark as a pixel sprite: three namespaces stacked from
 * bottom-left to top-right, each a one-pixel outline holding pods on a
 * checkerboard of slots. The namespaces behind are full and the front one has
 * room to spare. Drawn in currentColor on a transparent ground. An empty
 * `title` marks it decorative, for when the name is written beside it. One
 * sprite pixel is `dot` CSS pixels (1px per 32px of mark by default), so the
 * sprite is redrawn for its size and every pixel lands on whole screen pixels.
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
  const k = dot ?? Math.max(1, Math.round(size / 32))
  const n = Math.max(8, Math.round(size / k))
  const runs = useMemo(() => kuberneticRuns(n), [n])

  return (
    <svg
      data-slot="kubernetic-mark"
      width={size}
      height={size}
      // Inline, so containers that size every svg inside them (menu buttons) leave the mark as asked.
      style={{ width: size, height: size }}
      viewBox={`0 0 ${n} ${n}`}
      shapeRendering="crispEdges"
      className={cn("shrink-0", className)}
      role={title ? "img" : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
    >
      <g fill="currentColor">
        {runs.map((r) => (
          <rect key={`${r.x}-${r.y}`} x={r.x} y={r.y} width={r.w} height={1} />
        ))}
      </g>
    </svg>
  )
}
