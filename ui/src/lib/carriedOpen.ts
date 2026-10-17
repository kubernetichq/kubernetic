import { useCallback, useEffect, useRef, useState } from "react"

/**
 * Until when a popup of each `id` opens as it mounts: for as long as one is
 * open, then, once it unmounts, `KEEP_OPEN_MS`, long enough for the next
 * object's data to arrive, so leaving the screen for good doesn't open it on
 * a later one.
 */
const keptOpenUntil = new Map<string, number>()
const KEEP_OPEN_MS = 5000

/**
 * The open state of a popup on an object's screen (a hover card, a tooltip)
 * that stays open while ↑/↓ step to the next object: stepping mounts that
 * screen anew, rendering it before this one goes, so while one of `id` is
 * open, the next that mounts opens too. `carried` says it opened so, already
 * open: it doesn't animate in again. Closing it ends that.
 */
export function useCarriedOpen(id: string) {
  const [open, setOpen] = useState(() => Date.now() < (keptOpenUntil.get(id) ?? 0))
  const [carried, setCarried] = useState(open)
  const openRef = useRef(open)
  openRef.current = open
  useEffect(() => void (open && keptOpenUntil.set(id, Infinity)), [id, open])
  // Once gone, only for a moment.
  useEffect(() => () => void (openRef.current && keptOpenUntil.set(id, Date.now() + KEEP_OPEN_MS)), [id])
  const onOpenChange = useCallback(
    (o: boolean) => {
      if (!o) keptOpenUntil.delete(id)
      setOpen(o)
      setCarried(false)
    },
    [id],
  )
  return { open, onOpenChange, carried }
}
