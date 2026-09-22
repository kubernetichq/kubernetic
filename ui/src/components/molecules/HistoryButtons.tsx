import { ChevronLeft, ChevronRight } from "lucide-react"
import { useNavHistory } from "@/app/navHistory"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

/** Back / forward through the session history, for when the browser chrome isn't there (Storybook, embedded). */
export function HistoryButtons() {
  const { canGoBack, canGoForward, back, forward } = useNavHistory()
  return (
    <div className="flex items-center">
      <Tooltip>
        <TooltipTrigger asChild>
          {/* A span keeps the tooltip working while the button is disabled. */}
          <span>
            <Button variant="ghost" size="icon-sm" aria-label="Back" disabled={!canGoBack} onClick={back}>
              <ChevronLeft />
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom">Back (⌘[)</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <span>
            <Button variant="ghost" size="icon-sm" aria-label="Forward" disabled={!canGoForward} onClick={forward}>
              <ChevronRight />
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom">Forward (⌘])</TooltipContent>
      </Tooltip>
    </div>
  )
}
