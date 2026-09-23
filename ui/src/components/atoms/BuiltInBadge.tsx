import { Package, PencilRuler } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { BUILT_IN_REASON, CUSTOMIZED_REASON } from "@/lib/k8s"

/**
 * Marks one of the IDP's own objects as the built-in it ships with, or as the
 * hub's customization of one. Nothing for anything else.
 */
export function BuiltInBadge({ obj }: { obj: { $builtIn?: string } | undefined }) {
  const state = obj?.$builtIn
  if (state !== "original" && state !== "customized") return null
  const original = state === "original"
  const Icon = original ? Package : PencilRuler
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" className="gap-1 text-muted-foreground" tabIndex={0}>
          <Icon className="size-3" /> {original ? "Built-in" : "Customized"}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{original ? BUILT_IN_REASON : CUSTOMIZED_REASON}</TooltipContent>
    </Tooltip>
  )
}
