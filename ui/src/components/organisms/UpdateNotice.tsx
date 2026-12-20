import { ArrowUpRight, BookOpen, CircleArrowUp, Download, X } from "lucide-react"
import { useState } from "react"
import { useAccess, useUpdates } from "@/api/hooks"
import { APP_VERSION, LOCAL_MODE } from "@/api/idp"
import type { Update } from "@/api/types"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { SidebarMenuAction, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar"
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
 * The sidebar's notice of a newer version: one line of the sidebar's foot,
 * above the user menu, which never wraps however narrow the sidebar is
 * dragged (its text shortens instead). The text opens the release notes; its
 * tooltip says the rest (the version running, the OS the download needs).
 * Beside it the first thing to do, as an icon: the download in the app, the
 * upgrade steps in the Portal edition (none run locally in a browser, where
 * the notes are the download page). Closed with its ×, per browser and
 * version: the next one shows again, and the user menu and About still say
 * it. Only for those told of updates (`useToldOfUpdates`).
 */
export function UpdateNotice() {
  const update = useUpdate()
  const [dismissed, setDismissed] = useState(dismissedUpdate)
  if (!update || dismissed === update.version) return null
  const close = () => {
    dismissUpdate(update.version)
    setDismissed(update.version)
  }
  const running = APP_VERSION.replace(/^v/, "")
  const action = update.download
    ? { label: `Download ${update.version}`, href: update.download.url, icon: <Download /> }
    : LOCAL_MODE
      ? undefined
      : { label: "How to upgrade", href: UPGRADE_URL, icon: <BookOpen /> }
  return (
    <SidebarMenuItem role="status">
      <SidebarMenuButton
        asChild
        className={action ? "pr-13!" : undefined}
        tooltip={{
          hidden: false,
          side: "right",
          children: (
            <span className="flex max-w-64 flex-col gap-0.5">
              <span className="font-medium">Kubernetic {update.version} is out</span>
              {running && <span className="text-muted-foreground">You have {running}.</span>}
              {update.download?.minimumOs && <span className="text-muted-foreground">It needs {update.download.minimumOs} or later.</span>}
              <span className="text-muted-foreground">{update.download ? "Click for what's new." : "Click for the release notes."}</span>
            </span>
          ),
        }}
      >
        <a href={update.url} target="_blank" rel="noopener noreferrer">
          <CircleArrowUp className="text-primary" />
          {/* The version first: what a narrow sidebar must still show. */}
          <span className="text-xs">{update.version} is out</span>
        </a>
      </SidebarMenuButton>
      {action && (
        <SidebarMenuAction asChild className="right-7" title={action.label}>
          <a href={action.href} target="_blank" rel="noopener noreferrer" aria-label={action.label}>
            {action.icon}
          </a>
        </SidebarMenuAction>
      )}
      <SidebarMenuAction onClick={close} title="Close" aria-label="Close" className="text-muted-foreground">
        <X />
      </SidebarMenuAction>
    </SidebarMenuItem>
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
        {/* Its color through hover too. Hovered, the item gives everything inside it its own
            text color, the icon's shapes too, and WebKit (the desktop app) draws each shape's
            `currentColor` stroke in that: so the stroke is the color itself, which the shapes
            inherit as it is. */}
        <CircleArrowUp style={{ stroke: "var(--primary)" }} />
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
