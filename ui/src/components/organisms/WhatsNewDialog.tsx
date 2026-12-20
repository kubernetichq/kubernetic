import { ChevronDown } from "lucide-react"
import { useRef, useState } from "react"
import { APP_VERSION } from "@/api/idp"
import { MarkdownInline } from "@/components/molecules/Markdown"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { changelog, whatsNew, type Release } from "@/lib/changelog"

const formatDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })

/** One version's notes: its number and date, its own words, then each kind of change as a list. */
function ReleaseNotes({ release }: { release: Release }) {
  return (
    <section className="flex flex-col gap-3 border-t border-border/60 pt-5 first:border-0 first:pt-0">
      <header className="flex items-baseline gap-3">
        <h3 className="text-lg font-semibold tracking-tight">{release.version}</h3>
        <time dateTime={release.date} className="text-xs text-muted-foreground">
          {formatDate(release.date)}
        </time>
      </header>
      {release.groups.map((g, i) => (
        // In dark mode the text is a step dimmer than its bold, which stands out and is easier to read at length.
        <div key={i} className="flex flex-col gap-1.5 dark:text-foreground/80 dark:[&_strong]:text-foreground">
          {g.kind && <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{g.kind}</h4>}
          {g.blocks.map((b, j) =>
            b.type === "p" ? (
              <p key={j} className="text-sm leading-6">
                <MarkdownInline text={b.text} />
              </p>
            ) : (
              <ul key={j} className="ml-5 flex list-disc flex-col gap-1 text-sm leading-6 marker:text-muted-foreground">
                {b.items.map((item, k) => (
                  <li key={k}>
                    <MarkdownInline text={item} />
                  </li>
                ))}
              </ul>
            ),
          )}
        </div>
      ))}
    </section>
  )
}

/**
 * What's new in Kubernetic, from the changelog the build bundles
 * (`lib/changelog.ts`): newest first, in one scroll. Since a version
 * (`since`: the one this browser last ran, as the first start on a newer one
 * opens it), every version after it up to the one running, so one skipped is
 * told too; else the one running. The rest of the history follows behind
 * "Show earlier versions", in the same scroll. Opened once by a start on a
 * new version (`whatsNewOnStart`), and from the user menu and About.
 */
export function WhatsNewDialog({
  open,
  onOpenChange,
  since,
  running = APP_VERSION,
  releases = changelog(),
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  since?: string
  running?: string
  releases?: Release[]
}) {
  const { recent, earlier } = whatsNew(releases, running, since)
  const [earlierShown, setEarlierShown] = useState(false)
  const content = useRef<HTMLDivElement>(null)
  const change = (open: boolean) => {
    if (!open) setEarlierShown(false)
    onOpenChange(open)
  }
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        ref={content}
        // The dialog takes the focus, not "Show earlier versions": it is read first.
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          content.current?.focus({ preventScroll: true })
        }}
        className="flex max-h-[min(calc(var(--screen-svh)-4rem),48rem)] flex-col gap-4 sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle>What's new</DialogTitle>
          <DialogDescription>{since ? `What changed since ${since.replace(/^v/, "")}, the version you last used.` : "What changed in each version of Kubernetic."}</DialogDescription>
        </DialogHeader>
        <div className="-mr-2 flex min-h-0 flex-col gap-5 overflow-y-auto pr-2 select-text">
          {recent.length === 0 && <p className="text-sm text-muted-foreground">No release notes yet.</p>}
          {recent.map((r) => (
            <ReleaseNotes key={r.version} release={r} />
          ))}
          {earlier.length > 0 &&
            (earlierShown ? (
              earlier.map((r) => <ReleaseNotes key={r.version} release={r} />)
            ) : (
              <Button variant="outline" size="sm" className="self-start select-none" onClick={() => setEarlierShown(true)}>
                <ChevronDown /> Show earlier versions
              </Button>
            ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
