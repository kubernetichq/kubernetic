import { Columns3, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export interface PickableColumn {
  id: string
  label: string
  shown: boolean
  /** Always shown: it can't be turned off. */
  locked?: boolean
  /** Off by default: listed apart, under "Optional". */
  optional?: boolean
}

/**
 * Which of a table's columns show: a menu of them all, each a checkbox, those
 * shown by default first and the optional ones under their own heading, and
 * "Reset to default" to undo every change. The button carries a dot while
 * the columns differ from their defaults. The menu stays open between picks.
 */
export function ColumnPicker({ columns, changed, onToggle, onReset }: { columns: PickableColumn[]; changed: boolean; onToggle: (id: string) => void; onReset: () => void }) {
  const optional = columns.filter((c) => c.optional)
  const item = (c: PickableColumn) => (
    <DropdownMenuCheckboxItem key={c.id} checked={c.shown} disabled={c.locked} onCheckedChange={() => onToggle(c.id)} onSelect={(e) => e.preventDefault()}>
      {c.label}
    </DropdownMenuCheckboxItem>
  )
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" className="relative" aria-label={changed ? "Columns (changed)" : "Columns"}>
              <Columns3 />
              {changed && <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary ring-2 ring-background" />}
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Columns</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="max-h-96 min-w-48 overflow-y-auto">
        <DropdownMenuLabel>Columns</DropdownMenuLabel>
        {columns.filter((c) => !c.optional).map(item)}
        {optional.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Optional</DropdownMenuLabel>
            {optional.map(item)}
          </>
        )}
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
