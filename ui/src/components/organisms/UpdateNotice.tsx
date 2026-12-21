import { ArrowUpRight, BookOpen, CircleArrowUp, Download, LoaderCircle, RefreshCw, X } from "lucide-react"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { installing, useAccess, useCheckForUpdates, useInstallUpdate, useUpdates } from "@/api/hooks"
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
      { label: "Release notes", href: update.url, primary: false },
    ]
  }
  if (LOCAL_MODE) return [{ label: "Release notes", href: update.url, primary: true }]
  return [
    { label: "Release notes", href: update.url, primary: true },
    { label: "How to upgrade", href: UPGRADE_URL, primary: false },
  ]
}

/** What an install under way, or one that failed, says; nothing when none was asked for. */
function installText(update: Update): string | undefined {
  switch (update.install?.phase) {
    case "downloading":
      return `Downloading ${update.version}… ${update.install.percent}%`
    case "installing":
      return `Installing ${update.version}…`
    case "restarting":
      return "Restarting…"
    case "failed":
      return `${update.version} wasn't installed`
  }
}

/** Where to update an app a package manager installed. */
const managedText = (by: string) => `It was installed by ${by}: update it there.`

/** Starts the install. What stops it later is said where it was asked for; that it couldn't start, in a toast. */
function useStartInstall() {
  const { mutate, isPending } = useInstallUpdate()
  return { start: () => mutate(undefined, { onError: (e) => void toast.error("The update couldn't start", { description: e.message }) }), isPending }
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
 * it. An app a package manager installed (`managedBy`) says to update it
 * there. Where the app can install it (`installable`), the action is
 * "Update" instead of the download: the line then says how far it has got,
 * until the app restarts as the new version, or why it didn't. Closed or
 * not, that shows. Only for those told of updates (`useToldOfUpdates`).
 */
export function UpdateNotice() {
  const update = useUpdate()
  const [dismissed, setDismissed] = useState(dismissedUpdate)
  const { start, isPending } = useStartInstall()
  if (!update || (dismissed === update.version && !update.install)) return null
  const busy = installing(update)
  const failed = update.install?.phase === "failed"
  const text = installText(update)
  const close = () => {
    dismissUpdate(update.version)
    setDismissed(update.version)
  }
  const running = APP_VERSION.replace(/^v/, "")
  const install = update.installable && !busy
  const action = update.installable
    ? undefined
    : update.download
    ? { label: `Download ${update.version}`, href: update.download.url, icon: <Download /> }
    : LOCAL_MODE
      ? undefined
      : { label: "How to upgrade", href: UPGRADE_URL, icon: <BookOpen /> }
  return (
    <SidebarMenuItem role="status">
      <SidebarMenuButton
        asChild
        className={action || install ? "pr-13!" : undefined}
        tooltip={{
          hidden: false,
          side: "right",
          children: (
            <span className="flex max-w-64 flex-col gap-0.5">
              <span className="font-medium">Kubernetic {update.version} is out</span>
              {running && <span className="text-muted-foreground">You have {running}.</span>}
              {update.download?.minimumOs && <span className="text-muted-foreground">It needs {update.download.minimumOs} or later.</span>}
              {update.managedBy && <span className="text-muted-foreground">{managedText(update.managedBy)}</span>}
              {failed && <span className="text-muted-foreground">Installing it failed: {update.install?.error}.</span>}
              {install && <span className="text-muted-foreground">Update installs it and restarts Kubernetic.</span>}
              <span className="text-muted-foreground">Click for the release notes.</span>
            </span>
          ),
        }}
      >
        <a href={update.url} target="_blank" rel="noopener noreferrer">
          {busy ? <LoaderCircle className="animate-spin text-primary" /> : <CircleArrowUp className="text-primary" />}
          {/* The version first: what a narrow sidebar must still show. */}
          <span className="text-xs tabular-nums">{text ?? `${update.version} is out`}</span>
        </a>
      </SidebarMenuButton>
      {action && (
        <SidebarMenuAction asChild className="right-7" title={action.label}>
          <a href={action.href} target="_blank" rel="noopener noreferrer" aria-label={action.label}>
            {action.icon}
          </a>
        </SidebarMenuAction>
      )}
      {install && (
        <SidebarMenuAction className="right-7" onClick={start} disabled={isPending} title={failed ? "Try again" : `Update to ${update.version} and restart`} aria-label={failed ? "Try again" : `Update to ${update.version} and restart`}>
          {failed ? <RefreshCw /> : <Download />}
        </SidebarMenuAction>
      )}
      {!update.install && (
        <SidebarMenuAction onClick={close} title="Close" aria-label="Close" className="text-muted-foreground">
          <X />
        </SidebarMenuAction>
      )}
    </SidebarMenuItem>
  )
}

/** The user menu's entry for a newer version: where it leads first. */
export function UpdateMenuItem() {
  const update = useUpdate()
  const { start, isPending } = useStartInstall()
  if (!update) return null
  if (update.installable) {
    return (
      <DropdownMenuItem onSelect={start} disabled={isPending || installing(update)}>
        <CircleArrowUp style={{ stroke: "var(--primary)" }} />
        {installing(update) ? installText(update) : `Update to ${update.version}`}
        {!installing(update) && <span className="ml-auto text-xs text-muted-foreground">Restarts</span>}
      </DropdownMenuItem>
    )
  }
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

/**
 * About's line on updates: a newer version and where it leads, or that this is
 * the latest. Run locally it also checks when asked, by its button or at once
 * (`checkNow`), and says when that fails; the Portal edition's says nothing
 * while checks are off.
 */
export function UpdateStatus({ checkNow }: { checkNow?: boolean }) {
  const data = useUpdateCheck()
  const { start, isPending } = useStartInstall()
  const { mutate: check, isPending: checking, error } = useCheckForUpdates()
  useEffect(() => {
    if (checkNow) check()
  }, [checkNow, check])
  const update = data?.latest
  if (!update) {
    if (!LOCAL_MODE) return data?.checked ? <p className="text-sm text-muted-foreground">This is the latest version.</p> : null
    return (
      <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
        {checking ? <span>Checking for updates…</span> : error ? <span role="alert">{error.message}</span> : data?.checked && <span>This is the latest version.</span>}
        <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => check()} disabled={checking}>
          <RefreshCw className={checking ? "animate-spin" : undefined} />
          Check for updates
        </Button>
      </div>
    )
  }
  const busy = installing(update)
  // The download stays a way out when installing it failed.
  const links = updateLinks(update).filter((l) => !(l.primary && update.installable && !update.install))
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border bg-card px-3 py-2 text-sm">
      {busy ? <LoaderCircle className="size-4 shrink-0 animate-spin text-primary" /> : <CircleArrowUp className="size-4 shrink-0 text-primary" />}
      <span className="font-medium tabular-nums">{installText(update) ?? `Kubernetic ${update.version} is out.`}</span>
      {update.install?.error && (
        <span role="alert" className="basis-full text-muted-foreground">
          {update.install.error}
        </span>
      )}
      {!update.install && update.download?.minimumOs && <span className="text-muted-foreground">It needs {update.download.minimumOs} or later.</span>}
      {update.managedBy && <span className="text-muted-foreground">{managedText(update.managedBy)}</span>}
      <span className="ml-auto flex gap-1.5">
        {update.installable && !busy && (
          <Button size="sm" className="h-7 px-2.5 text-xs" onClick={start} disabled={isPending}>
            <Download />
            {update.install ? "Try again" : "Update and restart"}
          </Button>
        )}
        {!busy && links.map((l) => (
          <Button key={l.href} asChild size="sm" variant={l.primary && !update.installable ? "default" : "outline"} className="h-7 px-2.5 text-xs">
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
