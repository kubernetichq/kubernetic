/**
 * The Kubernetic mark as a pixel sprite, drawn at any grid size. Shared by the
 * KuberneticMark component and `pnpm favicon`, so the favicon is the mark at 16px.
 */

// The front card's outline on a 1000-unit grid, as points (x, y, x, y, ...); the two
// cards behind it are the same shape stepped down and to the left.
const CARD = [
  449.2, 644.0, 442.6, 643.8, 436.3, 643.2, 430.2, 642.3, 424.3, 640.9, 418.7, 639.2, 413.4, 637.2,
  408.3, 634.8, 403.5, 632.2, 399.0, 629.1, 394.8, 625.8, 390.9, 622.2, 387.3, 618.3, 384.0, 614.2,
  381.1, 609.7, 378.5, 605.1, 376.2, 600.1, 374.3, 595.0, 372.8, 589.6, 371.6, 584.0, 370.8, 578.2,
  370.5, 572.2, 370.5, 566.0, 370.9, 559.7, 371.7, 553.2, 424.6, 222.7, 425.9, 215.7, 427.7, 208.8,
  429.8, 202.1, 432.3, 195.5, 435.2, 189.2, 438.4, 183.2, 441.9, 177.3, 445.8, 171.7, 450.0, 166.3,
  454.4, 161.2, 459.2, 156.4, 464.2, 151.9, 469.5, 147.7, 475.0, 143.7, 480.7, 140.1, 486.6, 136.9,
  492.8, 133.9, 499.1, 131.4, 505.6, 129.2, 512.3, 127.3, 519.1, 125.9, 526.1, 124.8, 533.2, 124.2,
  540.4, 124.0, 710.8, 124.0, 718.0, 124.2, 725.0, 124.9, 731.9, 125.9, 738.7, 127.4, 745.2, 129.2,
  751.6, 131.4, 757.8, 134.0, 763.7, 137.0, 769.5, 140.3, 775.0, 143.9, 780.2, 147.9, 785.2, 152.1,
  790.0, 156.7, 794.4, 161.5, 798.5, 166.7, 802.3, 172.1, 805.9, 177.7, 809.0, 183.6, 811.8, 189.8,
  814.3, 196.1, 816.4, 202.7, 818.1, 209.5, 819.4, 216.4, 820.3, 223.5, 851.7, 552.4, 852.1, 559.0,
  852.1, 565.4, 851.7, 571.6, 851.0, 577.6, 849.8, 583.5, 848.3, 589.1, 846.4, 594.6, 844.2, 599.8,
  841.6, 604.7, 838.7, 609.5, 835.5, 613.9, 831.9, 618.1, 828.1, 622.1, 824.0, 625.7, 819.5, 629.0,
  814.8, 632.1, 809.9, 634.8, 804.6, 637.2, 799.2, 639.2, 793.4, 640.9, 787.5, 642.2, 781.3, 643.2,
  775.0, 643.8, 768.4, 644.0,
]
const STEP = { x: -108.8, y: 116 }
// The square of the 1000-unit grid the sprite is drawn from.
const BOX = { x: 108, y: 105, size: 790 }
// How full each namespace is with pods, front to back: the front one has room to spare.
const FILL = [0.2, 0.6, 1]
// How much the pods settle toward the bottom of their card (0 scattered evenly, 1 packed down).
const SETTLE = 0.7
// Picks where the pods land; this one makes no faces or symbols at any size.
const SEED = 2

/** A pixel of the sprite, as y * n + x. */
export type Cell = number

function inside(x: number, y: number, dx: number, dy: number) {
  let hit = false
  for (let i = 0, j = CARD.length - 2; i < CARD.length; j = i, i += 2) {
    const xi = CARD[i] + dx
    const yi = CARD[i + 1] + dy
    const xj = CARD[j] + dx
    const yj = CARD[j + 1] + dy
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

/** A stable pseudo-random number in [0, 1) for a cell of a card, so pods never move between renders. */
function hash(x: number, y: number, card: number) {
  let v = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(card, 2147483647) + Math.imul(SEED, 1274126177)) >>> 0
  v = Math.imul(v ^ (v >>> 13), 1274126177) >>> 0
  return ((v ^ (v >>> 16)) & 0xffffff) / 0x1000000
}

const sprites = new Map<number, Cell[]>()

/**
 * The lit pixels of the mark on an n x n grid: each card's one-pixel outline, a
 * one-pixel gap around the cards in front of it, and pods on a checkerboard of
 * slots inside, filled per FILL in fixed pseudo-random places.
 */
export function kuberneticSprite(n: number): Cell[] {
  const cached = sprites.get(n)
  if (cached) return cached
  const c = BOX.size / n
  const at = (x: number, y: number) => y * n + x
  // Each card's full shape: a pixel is in when most of a 3 x 3 sample of it is.
  const full = [0, 1, 2].map((k) => {
    const cells = new Set<Cell>()
    for (let gy = 0; gy < n; gy++)
      for (let gx = 0; gx < n; gx++) {
        let hits = 0
        for (let a = 0; a < 3; a++)
          for (let b = 0; b < 3; b++)
            if (inside(BOX.x + (gx + (a + 0.5) / 3) * c, BOX.y + (gy + (b + 0.5) / 3) * c, STEP.x * k, STEP.y * k)) hits++
        if (hits >= 5) cells.add(at(gx, gy))
      }
    return cells
  })
  const has = (set: Set<Cell>, x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && set.has(at(x, y))
  const near4 = (set: Set<Cell>, x: number, y: number) => has(set, x + 1, y) && has(set, x - 1, y) && has(set, x, y + 1) && has(set, x, y - 1)
  const lit = new Set<Cell>()
  full.forEach((shape, k) => {
    let top = n
    let bottom = 0
    shape.forEach((cell) => {
      top = Math.min(top, Math.floor(cell / n))
      bottom = Math.max(bottom, Math.floor(cell / n))
    })
    for (const cell of shape) {
      const x = cell % n
      const y = Math.floor(cell / n)
      // Hidden by, or within a pixel of, a card in front.
      let hidden = false
      for (let u = 0; u < k && !hidden; u++)
        for (let a = -1; a <= 1 && !hidden; a++) for (let b = -1; b <= 1 && !hidden; b++) if (has(full[u], x + a, y + b)) hidden = true
      if (hidden) continue
      if (!near4(shape, x, y)) {
        lit.add(cell) // outline
        continue
      }
      // The front card keeps a clear pixel inside its outline; the cards behind are packed to it.
      if (k === 0 && !(near4(shape, x + 1, y) && near4(shape, x - 1, y) && near4(shape, x, y + 1) && near4(shape, x, y - 1))) continue
      if ((x + y) % 2) continue
      const depth = (y - top) / Math.max(1, bottom - top)
      if (hash(x, y, k) < FILL[k] * (1 - SETTLE + SETTLE * 2 * depth)) lit.add(cell)
    }
  })
  const result = [...lit].sort((a, b) => a - b)
  sprites.set(n, result)
  return result
}

/** The sprite's lit pixels as one run per horizontal stretch, to draw as rects. */
export function kuberneticRuns(n: number) {
  const cells = kuberneticSprite(n)
  const out: { x: number; y: number; w: number }[] = []
  for (let i = 0; i < cells.length; ) {
    let j = i
    while (j + 1 < cells.length && cells[j + 1] === cells[j] + 1 && cells[j + 1] % n !== 0) j++
    out.push({ x: cells[i] % n, y: Math.floor(cells[i] / n), w: j - i + 1 })
    i = j + 1
  }
  return out
}
