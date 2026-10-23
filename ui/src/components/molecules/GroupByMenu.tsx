import { Group, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useQuietRefocus } from "@/hooks/use-quiet-refocus"
import { cn } from "@/lib/utils"
import { MENU, MENU_FOOT, MENU_OPTIONS, MENU_WIDTH } from "./ColumnFilters"

export interface GroupOption {
  id: string
  label: string
}

/**
 * What a table's rows are grouped by, as Notion's are: none, or one of
 * `options` (the columns there are values to group by). The button is
 * lit while the rows are grouped, and carries a dot while that differs
 * from the table's own; "Reset to default" puts that back.
 */
export function GroupByMenu({
  options,
  value,
  changed,
  onChange,
  onReset,
}: {
  options: GroupOption[]
  /** The option grouped by, `""` for none. */
  value: string
  changed: boolean
  onChange: (id: string) => void
  onReset: () => void
}) {
  const quiet = useQuietRefocus()
  const on = options.find((o) => o.id === value)
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild onFocus={quiet.onFocus}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="icon-sm"
              className={cn("relative", on && "text-primary")}
              aria-label={on ? `Grouped by ${on.label}${changed ? " (changed)" : ""}` : changed ? "Group by (changed)" : "Group by"}
            >
              <Group />
              {changed && <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary ring-2 ring-background" />}
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{on ? `Grouped by ${on.label}` : "Group by"}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className={cn(MENU, MENU_WIDTH)} onCloseAutoFocus={quiet.onCloseAutoFocus}>
        <div className={MENU_OPTIONS}>
          <DropdownMenuLabel>Group by</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={on ? value : ""} onValueChange={onChange}>
            <DropdownMenuRadioItem value="">None</DropdownMenuRadioItem>
            <DropdownMenuSeparator />
            {options.map((o) => (
              <DropdownMenuRadioItem key={o.id} value={o.id}>
                <span title={o.label} className="min-w-0 truncate">{o.label}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </div>
        <div className={MENU_FOOT}>
          <DropdownMenuItem disabled={!changed} onSelect={onReset}>
            <RotateCcw />
            Reset to default
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
