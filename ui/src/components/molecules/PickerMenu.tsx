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
 * `readOnly` is a choice that can't be made here (the screen on show doesn't
 * use it, or fixes it). `custom` lets what is typed be picked though it isn't
 * listed (a namespace the user may not list namespaces to find).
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
  readOnly,
  loading,
  placeholder,
  custom,
  note,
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
  /** Only says what is picked: grayed out, and the list doesn't open. */
  readOnly?: boolean
  loading?: boolean
  placeholder?: string
  /** The option for what is typed when no option's value is it, or null where it can't be picked. */
  custom?: (typed: string) => PickerOption | null
  /** Said above the list, e.g. why it may be short. */
  note?: ReactNode
  className?: string
}) {
  // The tooltip stays away while the list is open, so it doesn't cover it.
  const [tip, setTip] = useState(false)
  const [search, setSearch] = useState("")
  open = open && !readOnly
  const typed = search.trim()
  const extra = custom && typed && !options.some((o) => o.value === typed) ? custom(typed) : null
  const select = (v: string) => {
    onChange(v)
    onOpenChange(false)
  }
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (o) setSearch("")
        onOpenChange(o && !readOnly)
      }}
    >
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
                readOnly && "cursor-default text-muted-foreground opacity-60 hover:bg-transparent hover:text-muted-foreground dark:hover:bg-transparent",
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
          <CommandInput placeholder={placeholder ?? `Find ${label.toLowerCase()}…`} aria-label={label} value={search} onValueChange={setSearch} />
          {note && <p className="border-b px-3 py-2 text-xs text-muted-foreground">{note}</p>}
          <CommandList>
            {/* cmdk doesn't count what is typed as a match. */}
            {!extra && <CommandEmpty>{loading ? "Loading…" : "No match."}</CommandEmpty>}
            <CommandGroup>
              {options.map((o) => (
                <CommandItem key={o.value} value={`${o.value} ${o.keywords?.join(" ") ?? ""}`} data-checked={o.value === value} onSelect={() => select(o.value)}>
                  {o.label}
                </CommandItem>
              ))}
            </CommandGroup>
            {extra && (
              // Shown whatever the filter makes of it: it is what was typed.
              <CommandGroup forceMount>
                <CommandItem forceMount value={`custom:${extra.value}`} onSelect={() => select(extra.value)}>
                  {extra.label}
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
