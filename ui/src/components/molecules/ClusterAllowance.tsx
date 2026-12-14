import { Gauge } from "lucide-react"
import { useLicense } from "@/api/hooks"
import type { License } from "@/api/types"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { cn } from "@/lib/utils"

/** Where to ask for more clusters than the installation reaches. */
export const CONTACT_URL = "https://www.kubernetic.com/pricing"

/** "1 of 2 free clusters": how many are registered against how many the installation reaches, the hub's own included. */
export function clusterCount(license: License): string {
  const { limit, registered } = license.clusters
  return `${registered} of ${limit}${license.free ? " free" : ""} cluster${limit === 1 ? "" : "s"}`
}

export function ContactLink({ className }: { className?: string }) {
  return (
    <a className={cn("underline underline-offset-2", className)} href={CONTACT_URL} target="_blank" rel="noreferrer">
      contact us
    </a>
  )
}

/**
 * How many clusters are registered against how many the installation
 * reaches, before the limit is reached: so nobody meets it by surprise. A
 * warning once registering another would go past it. Nothing where nothing
 * is limited (run locally).
 */
export function ClusterAllowance({ className }: { className?: string }) {
  const license = useLicense()
  const l = license.data
  if (!l) return null
  const { limit, registered } = l.clusters
  const reached = l.free ? `This installation reaches the hub and ${limit - 1 === 1 ? "one more cluster" : `${limit - 1} more clusters`} without a license key` : `Its license covers ${limit} clusters`
  if (registered < limit) {
    return (
      <p className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", className)}>
        <Gauge className="size-3.5 shrink-0" />
        <span>
          <span className="font-medium text-foreground tabular-nums">{clusterCount(l)}</span>. {reached}: to reach more, <ContactLink />.
        </span>
      </p>
    )
  }
  return (
    <Alert variant="warning" className={className}>
      <Gauge />
      <AlertTitle className="tabular-nums">{clusterCount(l)}</AlertTitle>
      <AlertDescription className="text-xs">
        <span>
          {reached}, the first registered.{" "}
          {registered > limit
            ? `The ${registered - limit === 1 ? "newest is" : `${registered - limit} newest are`} not reached.`
            : "Another cluster registered won't be reached."}{" "}
          To reach more, <ContactLink />.
        </span>
      </AlertDescription>
    </Alert>
  )
}
