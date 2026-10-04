import { ChevronDown } from "lucide-react"
import { useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

export interface PickerOption {
  value: string
  label: ReactNode
  /** Text typed to find it; defaults to the value. */
  keywords?: string[]
}

/**
 * A compact button naming what is picked, opening a searchable list: for
 * choices a whole screen is looked at through, like the top bar's cluster.
 * `dimmed` marks a choice the screen on show doesn't use.
 */
export function PickerMenu({
  label,
  icon,
  value,
  display,
  options,
  onChange,
  open,
  onOpenChange,
  tooltip,
  shortcut,
  dimmed,
  readOnly,
  loading,
  placeholder,
  className,
}: {
  /** What is being picked, e.g. "Cluster"; names the button and the search field. */
  label: string
  icon?: ReactNode
  value: string
  /** What the button shows for `value`. */
  display: ReactNode
  options: PickerOption[]
  onChange: (value: string) => void
  open: boolean
  onOpenChange: (open: boolean) => void
  tooltip: string
  shortcut?: string
  dimmed?: boolean
  /** Only says what is picked: grayed out, and the list doesn't open. */
  readOnly?: boolean
  loading?: boolean
  placeholder?: string
  className?: string
}) {
  // The tooltip stays away while the list is open, so it doesn't cover it.
  const [tip, setTip] = useState(false)
  open = open && !readOnly
  return (
    <Popover open={open} onOpenChange={(o) => onOpenChange(o && !readOnly)}>
      <Tooltip open={tip && !open} onOpenChange={setTip}>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`${label}: ${typeof display === "string" ? display : value || "all"}`}
              aria-readonly={readOnly || undefined}
              className={cn(
                "h-7 max-w-56 gap-1.5 px-2 text-xs font-normal",
                (dimmed || readOnly) && "text-muted-foreground opacity-60",
                readOnly && "cursor-default hover:bg-transparent hover:text-muted-foreground dark:hover:bg-transparent",
                className,
              )}
            >
              {icon}
              <span className="truncate">{display}</span>
              {!readOnly && <ChevronDown className="size-3 opacity-60" />}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" shortcut={readOnly ? undefined : shortcut}>
          {tooltip}
        </TooltipContent>
      </Tooltip>
      <PopoverContent align="start" className="w-64 p-0">
        <Command>
          <CommandInput placeholder={placeholder ?? `Find ${label.toLowerCase()}…`} aria-label={label} />
          <CommandList>
            <CommandEmpty>{loading ? "Loading…" : "No match."}</CommandEmpty>
            <CommandGroup>
              {options.map((o) => (
                <CommandItem
                  key={o.value}
                  value={`${o.value} ${o.keywords?.join(" ") ?? ""}`}
                  data-checked={o.value === value}
                  onSelect={() => {
                    onChange(o.value)
                    onOpenChange(false)
                  }}
                >
                  {o.label}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
