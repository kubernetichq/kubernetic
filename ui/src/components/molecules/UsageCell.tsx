import { useResource } from "@/api/hooks"
import type { ObjectRef } from "@/api/types"
import { CopyButton } from "@/components/atoms/CopyButton"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatQuantity, type QuantityUnit } from "@/lib/quantity"
import { shareOf, type Usage } from "@/lib/usage"

/**
 * One row's CPU or memory use, as `kubectl top` gives it. On hover, the exact
 * value to copy and its share of what the pods request (a node's, of what it
 * can allocate): from the row when it is whole, else from its object, asked
 * for then (`objRef`), that row's alone, so a table never lists whole for it.
 * A dash says why there is none on hover: no running pods, pods it can't
 * tell, a node not reporting, no metrics-server.
 */
export function UsageCell({
  usage,
  field,
  loading,
  note,
  objRef,
}: {
  usage: Usage | undefined
  field: "cpu" | "memory"
  loading?: boolean
  note?: string
  /** The row's object, when the row is only its metadata (`isPartial`): what its usage is a share of is read from it, on hover. */
  objRef?: ObjectRef
}) {
  if (loading) return <Skeleton className="h-4 w-12" />
  const why =
    note ??
    (!usage
      ? "Its pods can't be told by a selector: see its page"
      : !usage.pods
        ? usage.of?.what === "allocatable"
          ? "metrics-server doesn't report it: is it Ready?"
          : "No running pods"
        : undefined)
  if (why || !usage) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="text-muted-foreground">
            —
          </span>
        </TooltipTrigger>
        <TooltipContent>{why}</TooltipContent>
      </Tooltip>
    )
  }
  // As kubectl top writes them, for the exact value on hover.
  const exact = field === "cpu" ? `${Math.round(usage.cpu * 1000)}m` : `${Math.round(usage.memory / 2 ** 20)}Mi`
  const unit: QuantityUnit = field === "cpu" ? "cpu" : "bytes"
  return (
    <Tooltip hoverable>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="tabular-nums underline decoration-muted-foreground/40 decoration-dotted underline-offset-4">
          {formatQuantity(usage[field], unit)}
        </span>
      </TooltipTrigger>
      {/* Rendered only while open: so is the object's request. */}
      <TooltipContent className="gap-2 pr-1.5">
        <span className="font-mono">{exact}</span>
        {objRef ? <AskedShare objRef={objRef} usage={usage} field={field} unit={unit} /> : <ShareText text={shareText(usage.of, usage[field], field, unit)} />}
        <CopyButton text={exact} />
      </TooltipContent>
    </Tooltip>
  )
}

/** `48% of 512 MiB requested`; that none is requested; nothing where there is nothing it is a share of. */
function shareText(of: Usage["of"], used: number, field: "cpu" | "memory", unit: QuantityUnit): string | undefined {
  if (!of) return undefined
  const total = of[field]
  if (!total) return of.what === "requested" ? `No ${field === "cpu" ? "CPU" : "memory"} requested` : undefined
  return `${Math.round((used / total) * 100)}% of ${formatQuantity(total, unit)} ${of.what}`
}

function ShareText({ text }: { text: string | undefined }) {
  return text ? <span className="text-muted-foreground">{text}</span> : null
}

/** The share, of the object asked for whole while the tooltip is open (watched meanwhile, cached after). */
function AskedShare({ objRef, usage, field, unit }: { objRef: ObjectRef; usage: Usage; field: "cpu" | "memory"; unit: QuantityUnit }) {
  const obj = useResource(objRef)
  if (obj.isPending) return <Skeleton className="h-3 w-24" />
  return <ShareText text={obj.data && shareText(shareOf(obj.data, usage), usage[field], field, unit)} />
}
