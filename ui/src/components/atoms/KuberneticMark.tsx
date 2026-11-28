import { useId } from "react"
import { cn } from "@/lib/utils"

// The front card, drawn on a 1000-unit grid; the two behind it are the same shape
// stepped down and to the left.
const CARD =
  "M449.2 644C395.8 644 363.3 605.8 371.7 553.2L424.6 222.7C433.8 165.5 482.4 124 540.4 124L710.8 124C768.8 124 814.8 165.8 820.3 223.5L851.7 552.4C856.7 605.5 821.8 644 768.4 644Z"
const STEP = { x: -108.8, y: 116 }
// Clear space between a card and the one in front of it.
const GAP = 28
// A square box around the three cards, so the mark fills the size it is given.
const BOX = { x: 116, y: 115, size: 770 }
// How strong each card is, front to back: each step back recedes toward the background.
const TONE = [1, 0.6, 0.35]

const layer = (i: number) => `translate(${STEP.x * i} ${STEP.y * i})`

/**
 * The Kubernetic mark: three cards rising from bottom-left to top-right, the
 * front one in currentColor and each card behind a step toward the background
 * (60%, then 35%), so they are darker grays on a dark ground and lighter ones
 * on a light ground. Transparent ground. An empty `title` marks it decorative,
 * for when the name is written beside it.
 */
export function KuberneticMark({
  size = 32,
  className,
  title = "Kubernetic",
}: {
  size?: number
  className?: string
  title?: string
}) {
  const id = useId().replace(/:/g, "")

  // A card's visible part: itself, less the cards in front of it and the gap around them.
  const visible = (i: number) => (
    <mask key={i} id={`${id}-m${i}`} maskUnits="userSpaceOnUse" x={BOX.x} y={BOX.y} width={BOX.size} height={BOX.size}>
      <path d={CARD} transform={layer(i)} fill="white" />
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
      <defs>{[2, 1].map(visible)}</defs>
      {[2, 1].map((i) => (
        // The mask goes on a group: on the card itself it would move with the card's transform.
        <g key={i} mask={`url(#${id}-m${i})`}>
          <path d={CARD} transform={layer(i)} fill="currentColor" fillOpacity={TONE[i]} />
        </g>
      ))}
      <path d={CARD} fill="currentColor" />
    </svg>
  )
}
