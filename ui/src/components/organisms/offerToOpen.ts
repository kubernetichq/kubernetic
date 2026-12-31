import { toast } from "sonner"
import { api } from "@/api/client"
import type { ActionSpec } from "@/api/idp"
import type { ObjectRef } from "@/api/types"
import { openInBrowser } from "@/lib/desktopWindow"
import { getPath } from "@/lib/path"

const ASK_EVERY_MS = 700
const GIVE_UP_MS = 30_000
/** Links such as these are signed for minutes: the offer is gone before most are. */
const OFFERED_MS = 5 * 60_000

/** What an object says at `path` once it is an http(s) URL; nothing within the time given to the controller that answers. */
async function urlOf(ref: ObjectRef, path: string): Promise<string | undefined> {
  for (const until = Date.now() + GIVE_UP_MS; Date.now() < until; ) {
    const at = getPath(await api.get(ref), path)
    if (typeof at === "string" && /^https?:\/\//i.test(at)) return at
    await new Promise((r) => setTimeout(r, ASK_EVERY_MS))
  }
}

/**
 * An action's `open`: waits for the object it created to be answered with a
 * link, and offers it. The user opens it, never the action: it leaves the
 * portal, for where a controller says.
 */
export async function offerToOpen(action: ActionSpec, title: string, made: ObjectRef) {
  const id = toast.loading(title, { description: "Waiting for the link…" })
  try {
    const url = await urlOf(made, action.open!)
    if (!url) return void toast.error(title, { id, description: `No link after ${GIVE_UP_MS / 1000}s: ${made.resource}/${made.name} hasn't been answered.` })
    toast.success(title, { id, description: `Ready at ${new URL(url).host}`, duration: OFFERED_MS, closeButton: true, action: { label: "Open", onClick: () => openInBrowser(url) } })
  } catch (err) {
    toast.error(`${action.label} failed`, { id, description: (err as Error)?.message ?? String(err) })
  }
}
