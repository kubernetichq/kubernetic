import { ArrowUpRight, CircleArrowUp, Download, X } from "lucide-react"
import { useState } from "react"
import { useAccess, useUpdates } from "@/api/hooks"
import { APP_VERSION, LOCAL_MODE } from "@/api/idp"
import type { Update } from "@/api/types"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { dismissedUpdate, dismissUpdate, UPGRADE_URL } from "@/lib/updates"

/**
 * Where a newer version leads, as links: in the desktop app its download
 * (opened in the browser, which saves it); elsewhere its release notes, and
 * for the Portal edition the upgrade steps, since whoever runs it upgrades
 * the image. Links with `target="_blank"`, which the desktop app hands to the
 * user's browser.
 */
export function updateLinks(update: Update): { label: string; href: string; primary: boolean }[] {
  if (update.download) {
    return [
      { label: "Download", href: update.download.url, primary: true },
      { label: "What's new", href: update.url, primary: false },
    ]
  }
  if (LOCAL_MODE) return [{ label: "Release notes", href: update.url, primary: true }]
  return [
    { label: "Release notes", href: update.url, primary: true },
    { label: "How to upgrade", href: UPGRADE_URL, primary: false },
  ]
}

/**
 * Whether this user is told of updates at all. Run locally, they are the one
 * who updates. In the Portal edition, only those who may change the portal
 * (the Studio's users, `platform-admins` in the seed) upgrade it: everyone
 * else sees the version they run, and nothing about a newer one.
 */
function useToldOfUpdates(): boolean {
  const access = useAccess()
  return LOCAL_MODE || !!access?.studio
}

/** What the last check found, for those told of updates; nothing for anyone else. */
function useUpdateCheck() {
  const told = useToldOfUpdates()
  const { data } = useUpdates(told)
  return told ? data : undefined
}

/** A newer version than the one running, once a check has found it, for those told of updates. */
export function useUpdate(): Update | undefined {
  return useUpdateCheck()?.latest
}

/**
 * The sidebar's notice of a newer version, above the user menu, until it is
 * closed (per browser, per version: the next one shows again); still said in
 * the user menu and About. Only for those told of updates (`useToldOfUpdates`).
 */
export function UpdateNotice() {
  const update = useUpdate()
  const [dismissed, setDismissed] = useState(dismissedUpdate)
  if (!update || dismissed === update.version) return null
  const close = () => {
    dismissUpdate(update.version)
    setDismissed(update.version)
  }
  return (
    <div role="status" className="relative flex flex-col gap-2 rounded-lg border bg-card p-3 text-xs shadow-xs">
      <button type="button" onClick={close} aria-label="Close" title="Close" className="absolute top-2 right-2 rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground">
        <X className="size-3.5" />
      </button>
      <div className="flex items-center gap-1.5 pr-5 font-medium">
        <CircleArrowUp className="size-4 shrink-0 text-primary" />
        Kubernetic {update.version} is out
      </div>
      {(APP_VERSION || update.download?.minimumOs) && (
        <p className="text-muted-foreground">
          {APP_VERSION && `You have ${APP_VERSION}.`} {update.download?.minimumOs && `It needs ${update.download.minimumOs} or later.`}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {updateLinks(update).map((l) =>
          l.primary ? (
            <Button key={l.href} asChild size="sm" className="h-7 px-2.5 text-xs">
              <a href={l.href} target="_blank" rel="noopener noreferrer">
                {update.download ? <Download /> : <ArrowUpRight />}
                {l.label}
              </a>
            </Button>
          ) : (
            <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer" className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
              {l.label}
            </a>
          ),
        )}
      </div>
    </div>
  )
}

/** The user menu's entry for a newer version: where it leads first. */
export function UpdateMenuItem() {
  const update = useUpdate()
  if (!update) return null
  const [first] = updateLinks(update)
  return (
    <DropdownMenuItem asChild>
      <a href={first.href} target="_blank" rel="noopener noreferrer">
        <CircleArrowUp className="text-primary" />
        {update.download ? `Download ${update.version}` : `${update.version} is out`}
        <span className="ml-auto text-xs text-muted-foreground">{update.download ? "" : first.label}</span>
      </a>
    </DropdownMenuItem>
  )
}

/** About's line on updates: a newer version and where it leads, or that this is the latest. Nothing while checks are off. */
export function UpdateStatus() {
  const data = useUpdateCheck()
  if (!data?.checked) return null
  const update = data.latest
  if (!update) return <p className="text-sm text-muted-foreground">This is the latest version.</p>
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border bg-card px-3 py-2 text-sm">
      <CircleArrowUp className="size-4 shrink-0 text-primary" />
      <span className="font-medium">Kubernetic {update.version} is out.</span>
      {update.download?.minimumOs && <span className="text-muted-foreground">It needs {update.download.minimumOs} or later.</span>}
      <span className="ml-auto flex gap-1.5">
        {updateLinks(update).map((l) => (
          <Button key={l.href} asChild size="sm" variant={l.primary ? "default" : "outline"} className="h-7 px-2.5 text-xs">
            <a href={l.href} target="_blank" rel="noopener noreferrer">
              {l.primary && update.download ? <Download /> : <ArrowUpRight />}
              {l.label}
            </a>
          </Button>
        ))}
      </span>
    </div>
  )
}
