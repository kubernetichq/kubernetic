import { ListFilter, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

export interface ColumnFilterOption {
  /** `""` stands for rows without a value. */
  value: string
  /** Rows that have it. */
  count?: number
}

/** More options than this get a box to find one in. */
const SEARCH_FROM = 8
/** Selected values the button names before it counts them instead. */
const NAMED = 2

const text = (value: string) => value || "None"

/**
 * One of a table's columns as a filter, beside its search box: a button
 * named after the column, opening its values to tick. Any number can be
 * picked, and a row passes with any one of them. The button says what is
 * picked; the list stays open between picks.
 */
export function ColumnFilter({ label, options, selected, onChange }: { label: string; options: ColumnFilterOption[]; selected: string[]; onChange: (selected: string[]) => void }) {
  const toggle = (value: string) => onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value])
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label={selected.length ? `${label}: ${selected.map(text).join(", ")}` : `Filter by ${label}`}
          className={cn("h-8 gap-1.5 px-2.5 text-xs font-normal", !selected.length && "border-dashed text-muted-foreground")}
        >
          <ListFilter className="size-3.5" />
          {label}
          {selected.length > 0 && (
            <>
              <span aria-hidden className="h-4 w-px bg-border" />
              {selected.length > NAMED ? (
                <Badge variant="secondary" className="px-1.5 font-normal">{selected.length} selected</Badge>
              ) : (
                selected.map((v) => (
                  <Badge key={v} variant="secondary" className="max-w-32 px-1.5 font-normal">
                    <span className="truncate">{text(v)}</span>
                  </Badge>
                ))
              )}
            </>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-0">
        <Command>
          {options.length > SEARCH_FROM && <CommandInput placeholder={`Find ${label.toLowerCase()}…`} aria-label={label} />}
          <CommandList>
            <CommandEmpty>No match.</CommandEmpty>
            <CommandGroup>
              {options.map((o) => (
                <CommandItem key={o.value} value={text(o.value)} data-checked={selected.includes(o.value)} onSelect={() => toggle(o.value)}>
                  <span className={cn("min-w-0 flex-1 truncate", !o.value && "text-muted-foreground italic")}>{text(o.value)}</span>
                  {o.count !== undefined && <span className="text-xs text-muted-foreground tabular-nums">{o.count}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
            {selected.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem value="clear filter" onSelect={() => onChange([])}>
                    <X />
                    Clear
                  </CommandItem>
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
