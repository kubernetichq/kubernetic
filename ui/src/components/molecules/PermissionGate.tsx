import type { ReactNode } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export const NO_PERMISSION = "Your access policies don't allow this."

/** Wraps a disabled control so it still explains, on hover or focus, why it is disabled. */
export function PermissionGate({ allowed, reason = NO_PERMISSION, children }: { allowed: boolean; reason?: string; children: ReactNode }) {
  if (allowed) return <>{children}</>
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0}>{children}</span>
      </TooltipTrigger>
      <TooltipContent>{reason}</TooltipContent>
    </Tooltip>
  )
}
