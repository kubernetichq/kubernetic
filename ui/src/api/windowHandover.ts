// What a tab torn off into a window of its own takes along, all at once: what
// that window would otherwise ask the backend for before its first screen
// (who the user is, the portal's own objects), and the lists, objects and
// histories the tab showed. So its first paint is the whole screen, not a
// loading one filling up. The window it left gives it (`./windowCache`); what
// it couldn't give is fetched as ever, one query at a time.
//
// Imported before the app's own bundle, which loads meanwhile: keep it light.

import type { QueryKey } from "@tanstack/react-query"
import { drawsWindowBar } from "@/lib/desktopWindow"
import { newTabId, tornOffFrom } from "@/lib/tabs"
import type { BackendConfig } from "./http"
import type { User } from "./types"

/** How long the new window waits for it: the other one is drawing the tab that took this one's place. */
const HANDOVER_MS = 400

const CHANNEL = "kubernetic:handover"

export interface HandedOver {
  config: BackendConfig
  user: User
  /** Answers of the giver's cache, and when each came. */
  queries: { key: QueryKey; data: unknown; at: number }[]
}

type Ask = { to: string; reply: string }

/** Asks the window this one's tab was torn off for what it has; undefined for any other window, and when it gives nothing in time. */
export async function takeOver(): Promise<HandedOver | undefined> {
  const from = drawsWindowBar() ? tornOffFrom() : undefined
  if (!from) return undefined
  // A channel of its own for the answer: the app's other windows needn't read it.
  const reply = `${CHANNEL}:${newTabId()}`
  const answer = new BroadcastChannel(reply)
  const ask = new BroadcastChannel(CHANNEL)
  try {
    return await new Promise<HandedOver | undefined>((resolve) => {
      setTimeout(resolve, HANDOVER_MS)
      answer.onmessage = (e: MessageEvent<HandedOver | undefined>) => resolve(e.data)
      ask.postMessage({ to: from, reply } satisfies Ask)
    })
  } finally {
    answer.close()
    ask.close()
  }
}

/** Gives the windows torn off the one named `name` what `give` says; returns what stops it. */
export function onTakeOver(name: string, give: () => HandedOver | undefined): () => void {
  const channel = new BroadcastChannel(CHANNEL)
  channel.onmessage = (e: MessageEvent<Ask>) => {
    if (e.data.to !== name) return
    const answer = new BroadcastChannel(e.data.reply)
    answer.postMessage(give())
    answer.close()
  }
  return () => channel.close()
}
