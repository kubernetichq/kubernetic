import { ChevronRight, Sparkles } from "lucide-react"
import { useDeferredValue, useMemo, useRef, useState } from "react"
import { useLicenses } from "@/api/hooks"
import { APP_VERSION } from "@/api/idp"
import type { LicenseFile, LicensedPackage } from "@/api/types"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { UpdateStatus } from "./UpdateNotice"

/**
 * A package, or one of Kubernetic's own files, folded until it is opened: its
 * files as written, to read or copy. Rendered only once opened: all of them
 * are most of a megabyte of text.
 */
function Notice({ title, version, license, files }: { title: string; version?: string; license?: string; files: LicenseFile[] }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="group border-b border-border/50 last:border-0" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex cursor-default list-none items-center gap-2 py-1.5 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
        <span className="min-w-0 truncate font-mono text-xs">{title}</span>
        {version && <span className="shrink-0 font-mono text-xs text-muted-foreground">{version}</span>}
        {license && (
          <Badge variant="outline" className="ml-auto shrink-0 font-normal">
            {license}
          </Badge>
        )}
      </summary>
      {open && (
        <div className="flex flex-col gap-3 pb-3 pl-5.5">
          {files.map((f) => (
            <section key={f.name} className="flex flex-col gap-1">
              {files.length > 1 && <h4 className="text-xs text-muted-foreground">{f.name}</h4>}
              <pre className="max-h-80 overflow-auto rounded-md bg-muted/50 p-3 text-[11px] leading-relaxed break-words whitespace-pre-wrap">{f.text.trimEnd()}</pre>
            </section>
          ))}
        </div>
      )}
    </details>
  )
}

const matches = (p: LicensedPackage, q: string) => p.name.toLowerCase().includes(q) || p.license.toLowerCase().includes(q)

/**
 * About Kubernetic: its version and license, and the open-source licenses of
 * everything it is made of, as the binary carries them (`GET /api/licenses`,
 * `backend/notices`): the Go modules it links and the npm packages its UI
 * bundles, each folded to its license files. The user menu opens it, and the
 * desktop app's "About Kubernetic" (`onAboutRequest`). Beside its version,
 * "What's new" (`onWhatsNew`) opens that version's notes.
 */
export function AboutDialog({
  open,
  onOpenChange,
  onWhatsNew,
  checkUpdates,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onWhatsNew?: () => void
  /** Checks for a newer version at once: the desktop app's "Check for Updates…" opened it. */
  checkUpdates?: boolean
}) {
  const { data, error, isPending } = useLicenses(open)
  const [query, setQuery] = useState("")
  const q = useDeferredValue(query.trim().toLowerCase())
  const shown = useMemo(() => (data?.packages ?? []).filter((p) => !q || matches(p, q)), [data, q])
  const content = useRef<HTMLDivElement>(null)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={content}
        // The dialog takes the focus, not the search box: the list is read more than it is searched.
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          content.current?.focus({ preventScroll: true })
        }}
        // One height whatever the search leaves, so it doesn't jump as the list narrows: the list scrolls inside.
        className="flex h-[min(calc(var(--screen-svh)-4rem),48rem)] flex-col gap-4 sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle>About Kubernetic</DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              The Kubernetes-native developer portal{APP_VERSION && <span className="font-mono"> · {APP_VERSION}</span>}
            </span>
            {onWhatsNew && (
              <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onWhatsNew}>
                <Sparkles /> What's new
              </Button>
            )}
          </DialogDescription>
        </DialogHeader>
        <UpdateStatus checkNow={checkUpdates} />
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error.message}
          </p>
        ) : isPending ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-5" />
            ))}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-4">
            <section className="flex flex-col gap-2">
              <p className="text-sm text-muted-foreground">
                Kubernetic is licensed under the Apache License 2.0, except for its <code className="font-mono text-xs">ee/</code> directories, under the
                Kubernetic Enterprise Edition License.
              </p>
              <div>
                <Notice title="NOTICE" files={[{ name: "NOTICE", text: data.notice }]} />
                <Notice title="LICENSE" license="Apache-2.0" files={[{ name: "LICENSE", text: data.license }]} />
                <Notice title="ee/LICENSE" license="Kubernetic EE" files={[{ name: "ee/LICENSE", text: data.eeLicense }]} />
              </div>
            </section>
            <section className="flex min-h-0 flex-1 flex-col gap-2">
              <div className="flex items-baseline gap-2">
                <h3 className="text-sm font-medium">Open-source licenses</h3>
                <span className="font-mono text-xs text-muted-foreground">{q ? `${shown.length}/${data.packages.length}` : data.packages.length}</span>
              </div>
              <p className="text-sm text-muted-foreground">Kubernetic includes these third-party packages, each under its own license.</p>
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search packages or licenses" aria-label="Search packages or licenses" className="h-8" />
              <div className="-mr-2 min-h-0 overflow-y-auto pr-2">
                {shown.map((p) => (
                  <Notice key={`${p.ecosystem}:${p.name}@${p.version}`} title={p.name} version={p.version} license={p.license || undefined} files={p.files} />
                ))}
                {shown.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">No package matches.</p>}
              </div>
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
