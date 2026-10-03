import { Columns3, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useQuietRefocus } from "@/hooks/use-quiet-refocus"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { FilterValues, MENU, MENU_FOOT, MENU_OPTIONS, MENU_WIDTH, SUB_CONTENT, type ColumnFilterOption } from "./ColumnFilters"

export interface PickableColumn {
  id: string
  label: string
  shown: boolean
  /** Always shown: it can't be turned off. */
  locked?: boolean
}

/** Columns to add that the table doesn't list: the keys of its rows' labels (or annotations), those ticked each showing in a column. */
export interface AddableColumns {
  id: string
  label: string
  /** The keys, and the rows that have each. */
  options: ColumnFilterOption[]
  selected: string[]
}

/**
 * Which of a table's columns show: a menu of them all, each a checkbox, and
 * "Reset to default" to undo every change, which stays in view under the
 * columns as they scroll. The button carries a dot while
 * the columns differ from their defaults. The menu stays open between picks.
 * Under the columns, `add` opens the labels and annotations to add as
 * columns, by key: one added stays ticked there, where unticking it takes
 * it off again, and its entry says how many are.
 */
export function ColumnPicker({
  columns,
  changed,
  onToggle,
  onReset,
  add = [],
  onAdd,
}: {
  columns: PickableColumn[]
  changed: boolean
  onToggle: (id: string) => void
  onReset: () => void
  add?: AddableColumns[]
  onAdd?: (id: string, selected: string[]) => void
}) {
  const quiet = useQuietRefocus()
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild onFocus={quiet.onFocus}>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" className="relative" aria-label={changed ? "Columns (changed)" : "Columns"}>
              <Columns3 />
              {changed && <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary ring-2 ring-background" />}
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Columns</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className={cn(MENU, MENU_WIDTH)} onCloseAutoFocus={quiet.onCloseAutoFocus}>
        <div className={MENU_OPTIONS}>
        <DropdownMenuLabel>Columns</DropdownMenuLabel>
        {columns.map((c) => (
          <DropdownMenuCheckboxItem key={c.id} checked={c.shown} disabled={c.locked} onCheckedChange={() => onToggle(c.id)} onSelect={(e) => e.preventDefault()}>
            <span title={c.label} className="min-w-0 truncate">{c.label}</span>
          </DropdownMenuCheckboxItem>
        ))}
        {add.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Add a column</DropdownMenuLabel>
            {add.map((a) => (
              <DropdownMenuSub key={a.id}>
                <DropdownMenuSubTrigger>
                  <span className="flex-1">{a.label}</span>
                  {a.selected.length > 0 && <span aria-label={`${a.selected.length} added`} className="rounded-full bg-primary/10 px-1.5 text-xs font-medium text-primary tabular-nums">{a.selected.length}</span>}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className={SUB_CONTENT}>
                  <FilterValues filter={a} onChange={(selected) => onAdd?.(a.id, selected)} />
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ))}
          </>
        )}
        </div>
        <div className={MENU_FOOT}>
        <DropdownMenuItem disabled={!changed} onSelect={(e) => {
          e.preventDefault()
          onReset()
        }}>
          <RotateCcw />
          Reset to default
        </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
