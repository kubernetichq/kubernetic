import { PanelLeftIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/** Shows or hides the sidebar, as [ does: in the desktop app's window bar, and in the top bar while it is hidden. */
export function SidebarToggle({ open, onToggle, size = "icon-sm", className }: { open: boolean; onToggle: () => void; size?: "icon-xs" | "icon-sm"; className?: string }) {
  const label = open ? "Hide sidebar" : "Show sidebar"
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size={size} aria-label={label} aria-expanded={open} onClick={onToggle} className={cn("text-muted-foreground", className)}>
          <PanelLeftIcon />
        </Button>
      </TooltipTrigger>
      <TooltipContent shortcut="[">{label}</TooltipContent>
    </Tooltip>
  )
}
