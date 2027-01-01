import { ChevronDownIcon } from "lucide-react"
import { useState, type ReactNode } from "react"
import { TruncatedText } from "@/components/atoms/TruncatedText"
import { Command,CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

export interface SelectOption {
  value: string
  label: ReactNode
  disabled?: boolean
  /** Text typed to find it, besides the value (and the label, when it is text). */
  keywords?: string[]
}

/** A text label cut short says all of it on hover; any other is shown as it is. */
const labelOf = (o: SelectOption) => (typeof o.label === "string" ? <TruncatedText text={o.label} className="max-w-full min-w-0" /> : o.label)

/** cmdk falls back to an item's text for an empty value; "" is mapped to a sentinel. */
const EMPTY = "__empty__"

/**
 * Ranks an option for what is typed: a name that starts with it first, then
 * one with a word that does (the `v1` of `apps/v1/deployments`), then one
 * that merely contains it.
 */
export function rankMatch(value: string, search: string, keywords: string[] = []): number {
  const q = search.trim().toLowerCase()
  if (!q) return 1
  const names = [...keywords, ...value.split("/"), value].map((n) => n.toLowerCase())
  if (names.some((n) => n === q)) return 1
  if (names.some((n) => n.startsWith(q))) return 0.8
  if (names.some((n) => n.split(/[^a-z0-9]+/).some((w) => w.startsWith(q)))) return 0.5
  if (names.some((n) => n.includes(q))) return 0.2
  return 0
}

/**
 * A form field picking one option: a button opening a searchable list that
 * scrolls. `custom` lets what is typed be picked though it isn't listed.
 */
export function SelectField({
  id,
  describedBy,
  label,
  value,
  options,
  onChange,
  placeholder = "Select…",
  disabled,
  custom,
  className,
}: {
  id?: string
  /** The id of the text describing it: its help, or its error. */
  describedBy?: string
  label?: string
  value: string | undefined
  options: SelectOption[]
  onChange: (v: string) => void
  placeholder?: string
  disabled?: boolean
  /** The option for what is typed when no option's value is it, or null where it can't be picked. */
  custom?: (typed: string) => SelectOption | null
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState("")
  const selected = value === undefined ? undefined : options.find((o) => o.value === value)
  const typed = search.trim()
  const extra = custom && typed && !options.some((o) => o.value === typed) ? custom(typed) : null
  const select = (v: string) => {
    onChange(v)
    setOpen(false)
  }
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      {label && (
        <Label htmlFor={id} className="text-xs text-muted-foreground">
          {label}
        </Label>
      )}
      <Popover
        open={open}
        onOpenChange={(o) => {
          if (o) setSearch("")
          setOpen(o)
        }}
        modal
      >
        <PopoverTrigger asChild>
          <button
            id={id}
            type="button"
            role="combobox"
            // Said for WebKit, as a Button's is.
            tabIndex={0}
            aria-expanded={open}
            aria-describedby={describedBy}
            aria-label={label || id ? undefined : placeholder}
            disabled={disabled}
            className="flex h-8 w-full min-w-0 items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent py-2 pr-2 pl-2.5 text-left text-[13px] whitespace-nowrap transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-focus-shown:border-ring data-focus-shown:ring-3 data-focus-shown:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 dark:hover:bg-input/50"
          >
            <span className={cn("flex min-w-0 items-center gap-1.5 truncate", !selected && "text-muted-foreground")}>{selected ? labelOf(selected) : placeholder}</span>
            <ChevronDownIcon className="pointer-events-none size-4 shrink-0 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        {/* As wide as its longest option, never narrower than the field nor wider than the room beside it. */}
        <PopoverContent
          align="start"
          className="w-max max-w-[min(36rem,var(--radix-popover-content-available-width))] min-w-[max(12rem,var(--radix-popover-trigger-width))] p-0"
        >
          <Command filter={rankMatch}>
            <CommandInput placeholder={label ? `Find ${label.toLowerCase()}…` : "Find…"} aria-label={label} value={search} onValueChange={setSearch} />
            <CommandList>
              {/* cmdk doesn't count what is typed as a match. */}
              {!extra && <CommandEmpty>{custom && !typed ? "Type a name." : "No match."}</CommandEmpty>}
              {/* Mounted afresh once what was typed is wiped out: cmdk leaves the rows as it sorted them. */}
              <CommandGroup key={typed ? "matching" : "all"}>
                {options.map((o) => (
                  <CommandItem
                    key={o.value || EMPTY}
                    value={o.value || EMPTY}
                    keywords={[...(typeof o.label === "string" ? [o.label] : []), ...(o.keywords ?? [])]}
                    disabled={o.disabled}
                    data-checked={o.value === value}
                    onSelect={() => select(o.value)}
                    className="text-[13px]"
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2 truncate">{labelOf(o)}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
              {extra && (
                // Shown whatever the filter makes of it: it is what was typed.
                <CommandGroup forceMount>
                  <CommandItem forceMount value={`custom/${extra.value}`} onSelect={() => select(extra.value)} className="text-[13px]">
                    <span className="flex min-w-0 flex-1 items-center gap-2 truncate">{extra.label}</span>
                  </CommandItem>
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  )
}
