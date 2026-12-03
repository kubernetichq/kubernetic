import { Group, RotateCcw } from "lucide-react"
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { MENU, MENU_FOOT, MENU_OPTIONS, MENU_WIDTH } from "./ColumnFilters"
import { ToolbarMenu } from "./toolbarMenu"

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
  const on = options.find((o) => o.id === value)
  return (
    <ToolbarMenu
      icon={Group}
      label={on ? `Grouped by ${on.label}` : "Group by"}
      ariaLabel={on ? `Grouped by ${on.label}${changed ? " (changed)" : ""}` : changed ? "Group by (changed)" : "Group by"}
      changed={changed}
      active={!!on}
      contentClassName={cn(MENU, MENU_WIDTH)}
    >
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
    </ToolbarMenu>
  )
}
