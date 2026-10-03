import { Columns3, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useQuietRefocus } from "@/hooks/use-quiet-refocus"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export interface PickableColumn {
  id: string
  label: string
  shown: boolean
  /** Always shown: it can't be turned off. */
  locked?: boolean
}

/**
 * Which of a table's columns show: a menu of them all, each a checkbox, and
 * "Reset to default" to undo every change. The button carries a dot while
 * the columns differ from their defaults. The menu stays open between picks.
 */
export function ColumnPicker({ columns, changed, onToggle, onReset }: { columns: PickableColumn[]; changed: boolean; onToggle: (id: string) => void; onReset: () => void }) {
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
      <DropdownMenuContent align="end" className="max-h-96 min-w-48 overflow-y-auto" onCloseAutoFocus={quiet.onCloseAutoFocus}>
        <DropdownMenuLabel>Columns</DropdownMenuLabel>
        {columns.map((c) => (
          <DropdownMenuCheckboxItem key={c.id} checked={c.shown} disabled={c.locked} onCheckedChange={() => onToggle(c.id)} onSelect={(e) => e.preventDefault()}>
            {c.label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!changed} onSelect={(e) => {
          e.preventDefault()
          onReset()
        }}>
          <RotateCcw />
          Reset to default
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
