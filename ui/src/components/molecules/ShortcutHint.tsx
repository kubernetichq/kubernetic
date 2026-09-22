import { Kbd } from "@/components/atoms/Kbd"
import { TooltipContent } from "@/components/ui/tooltip"

/**
 * A tooltip naming a control and the key that does the same thing. In the page's
 * own colors rather than inverted, so the key cap reads as a key cap in light and
 * dark alike.
 */
export function ShortcutHint({ label, keyCap, ...props }: { label: string; keyCap: string } & Omit<React.ComponentProps<typeof TooltipContent>, "children">) {
  return (
    <TooltipContent className="border bg-popover text-popover-foreground [&_svg]:bg-popover [&_svg]:fill-popover" {...props}>
      {label} <Kbd className="bg-muted">{keyCap}</Kbd>
    </TooltipContent>
  )
}
