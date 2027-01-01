import { Maximize2, Minimize2, X } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { focusShown } from "@/lib/focusShown"
import { cn } from "@/lib/utils"

/** What takes typing: a field, a picker, or an editor. */
const FIELDS = "input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[role='combobox']:not([disabled]):not([data-disabled]),[contenteditable='true']"

/**
 * A large dialog in the middle of the screen, for editing an object without
 * leaving the page: a button makes it cover the whole window, and Escape
 * closes it. `children` fill the body, which scrolls.
 */
export function LargeDialog({
  title,
  description,
  open,
  onOpenChange,
  children,
  bodyClassName,
}: {
  title: ReactNode
  description?: ReactNode
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
  bodyClassName?: string
}) {
  const [fullScreen, setFullScreen] = useState(false)
  // Each opening starts at the dialog's own size, however it was closed.
  useEffect(() => {
    if (!open) setFullScreen(false)
  }, [open])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        // Radix would focus the first button, full screen, whose tooltip then takes the
        // first Escape. Focus the first thing to type in, else the dialog itself, where
        // Escape closes it. (A field that autofocuses itself keeps it: this doesn't run.)
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          const content = e.currentTarget as HTMLElement
          const field = content.querySelector<HTMLElement>(FIELDS)
          if (field) focusShown(field)
          else content.focus()
        }}
        className={cn(
          "flex flex-col gap-0 p-0 sm:max-w-none",
          fullScreen ? "top-(--window-bar) left-0 h-(--screen-dvh) w-(--screen-vw) max-w-none translate-x-0 translate-y-0 rounded-none bg-sidebar ring-0" : "h-[calc(var(--screen-dvh)*0.85)] max-w-[calc(100%-2rem)] sm:w-[min(72rem,calc(100%-4rem))]",
        )}
      >
        <DialogHeader className="flex-row items-start gap-3 border-b p-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <DialogTitle className="flex items-center gap-2">{title}</DialogTitle>
            <DialogDescription className={cn(!description && "sr-only")}>{description ?? "Press Escape to close."}</DialogDescription>
          </div>
          <div className="-mt-1 -mr-1 flex shrink-0 items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={fullScreen ? "Exit full screen" : "Full screen"} onClick={() => setFullScreen((f) => !f)}>
                  {fullScreen ? <Minimize2 /> : <Maximize2 />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{fullScreen ? "Exit full screen" : "Full screen"}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <DialogClose asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="Close">
                    <X />
                  </Button>
                </DialogClose>
              </TooltipTrigger>
              <TooltipContent shortcut="Esc">Close</TooltipContent>
            </Tooltip>
          </div>
        </DialogHeader>
        <div className={cn("min-h-0 flex-1 overflow-y-auto p-4", bodyClassName)}>{children}</div>
      </DialogContent>
    </Dialog>
  )
}
