import { Braces, Download, Ellipsis, FileCode, FileSpreadsheet, FileText, SquareTerminal, type LucideIcon } from "lucide-react"
import { useState, type ReactNode } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { download } from "@/lib/download"
import { FORMATS, type Format, type TableData } from "@/lib/tableExport"
import { InTableMenu } from "./toolbarMenu"

const ICONS: Record<Format, LucideIcon> = { csv: FileSpreadsheet, json: Braces, markdown: FileText, yaml: FileCode }

/**
 * A table's "…", right of its columns menu: its rows downloaded as CSV,
 * JSON, Markdown or YAML (those it lists now, under the columns it shows),
 * and the `kubectl get` that lists the same objects, to copy. Where the
 * toolbar is too narrow for its other menus (filters, grouping, columns),
 * they are submenus here, first.
 */
export function TableMenu({
  name,
  data,
  command,
  menus,
  menusShown,
  menusChanged,
}: {
  /** The file's name, without its extension. */
  name: string
  /** The rows it lists now, in its order, under the columns it shows: read when asked. */
  data: () => TableData
  /** The `kubectl get` listing the same objects; none where kubectl reaches nothing (the local store). */
  command?: string
  /** The toolbar's other menus (`ToolbarMenu`s), for when it has no room for them. */
  menus?: ReactNode
  /** Whether the toolbar shows `menus` itself: asked as the "…" opens. */
  menusShown?: () => boolean
  /** One of `menus` differs from its default: a dot on the "…" while it holds them. */
  menusChanged?: boolean
}) {
  const [inside, setInside] = useState(false)
  const save = (format: Format) => {
    const f = FORMATS[format]
    download(`${name}.${f.ext}`, f.render(data()), f.type)
  }
  const copy = (command: string) =>
    void navigator.clipboard?.writeText(command).then(
      () => toast.success(command.includes("\n") ? "kubectl commands copied" : "kubectl command copied"),
      () => toast.error("Couldn't copy to the clipboard"),
    )
  return (
    <DropdownMenu onOpenChange={(open) => open && setInside(!!menus && !menusShown?.())}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" className="relative" aria-label="More actions">
              <Ellipsis />
              {/* As the toolbar's menus carry one, while they are in here: where the toolbar has no room for them. */}
              {menusChanged && <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary ring-2 ring-background @min-[28rem]/toolbar:hidden" />}
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>More actions</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-48">
        {inside && (
          <>
            <InTableMenu.Provider value={true}>{menus}</InTableMenu.Provider>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Download /> Download
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {(Object.keys(FORMATS) as Format[]).map((f) => {
              const Icon = ICONS[f]
              return (
                <DropdownMenuItem key={f} onSelect={() => save(f)}>
                  <Icon /> {FORMATS[f].label}
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {command && (
          <DropdownMenuItem onSelect={() => copy(command)} className="whitespace-nowrap">
            <SquareTerminal /> Copy kubectl command
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
