import { ChevronLeft, ChevronRight } from "lucide-react"
import { useRef, useState, type ComponentType } from "react"
import { useNavHistory, type NavEntry } from "@/app/navHistory"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

const LONG_PRESS_MS = 400
const MAX_ENTRIES = 15

/**
 * Tooltips in the top bar sit beside their button, clear of the menus that open
 * below. They let the pointer through, since they overlap the next button.
 */
export const TOP_BAR_TOOLTIP = { side: "right", sideOffset: 4, className: "pointer-events-none" } as const

/**
 * Back / forward through the session history, for when the browser chrome isn't
 * there (Storybook, embedded). Hold (or right-click) either one to jump further.
 */
export function HistoryButtons() {
  const nav = useNavHistory()
  return (
    <div className="flex items-center">
      <HistoryButton label="Back" shortcut="⌘[" icon={ChevronLeft} enabled={nav.canGoBack} onStep={nav.back} entries={nav.backEntries} onJump={nav.go} />
      <HistoryButton label="Forward" shortcut="⌘]" icon={ChevronRight} enabled={nav.canGoForward} onStep={nav.forward} entries={nav.forwardEntries} onJump={nav.go} />
    </div>
  )
}

function HistoryButton({
  label,
  shortcut,
  icon: Icon,
  enabled,
  onStep,
  entries,
  onJump,
}: {
  label: string
  shortcut: string
  icon: ComponentType
  enabled: boolean
  onStep: () => void
  entries: { entry: NavEntry; delta: number }[]
  onJump: (delta: number) => void
}) {
  const [open, setOpen] = useState(false)
  const [tip, setTip] = useState(false)
  // Once the menu opens, the tooltip stays away until the pointer or focus leaves the
  // button, so it doesn't cover the menu or pop up again when the menu closes onto it.
  const quiet = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // Set when a hold opened the menu, so the release doesn't also step.
  const held = useRef(false)
  const cancel = () => clearTimeout(timer.current)
  const openMenu = () => {
    quiet.current = true
    setTip(false)
    setOpen(true)
  }

  return (
    <DropdownMenu open={open} onOpenChange={(o) => (o ? openMenu() : setOpen(false))}>
      <Tooltip open={tip} onOpenChange={(o) => setTip(o && !quiet.current)}>
        <TooltipTrigger asChild>
          {/* A span keeps the tooltip working while the button is disabled. */}
          <span onPointerLeave={() => (quiet.current = open)} onBlur={() => (quiet.current = open)}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={label}
                disabled={!enabled}
                // The menu opens on a hold, not on press: stop the trigger's own pointer and key handling.
                onPointerDown={(e) => {
                  e.preventDefault()
                  if (e.button !== 0) return
                  held.current = false
                  cancel()
                  timer.current = setTimeout(() => {
                    held.current = true
                    openMenu()
                  }, LONG_PRESS_MS)
                }}
                onPointerUp={cancel}
                onPointerLeave={cancel}
                onContextMenu={(e) => {
                  e.preventDefault()
                  cancel()
                  openMenu()
                }}
                onClick={() => {
                  if (held.current) held.current = false
                  else onStep()
                }}
                onKeyDown={(e) => {
                  // Enter/Space step; ArrowDown still opens the menu.
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    onStep()
                  }
                }}
              >
                <Icon />
              </Button>
            </DropdownMenuTrigger>
          </span>
        </TooltipTrigger>
        <TooltipContent {...TOP_BAR_TOOLTIP}>
          {label} ({shortcut})
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="start" className="w-64">
        {entries.slice(0, MAX_ENTRIES).map(({ entry, delta }) => (
          <DropdownMenuItem key={entry.key} onSelect={() => onJump(delta)}>
            <DynamicIcon name={entry.icon} className="text-muted-foreground" />
            <span className="truncate">{entry.title ?? entry.path}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
