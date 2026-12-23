import { Search, X } from "lucide-react"
import type { KeyboardEvent } from "react"
import { Kbd } from "@/components/atoms/Kbd"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

/** What is searched for is names and output, not prose: the browser, or macOS, never corrects, completes or underlines it. */
const VERBATIM = { autoComplete: "off", autoCorrect: "off", autoCapitalize: "none", spellCheck: false, writingsuggestions: "false" }

export function SearchInput({
  value,
  onChange,
  placeholder = "Search…",
  shortcut,
  onKeyDown,
  className,
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  /** The key that focuses it, shown in it while it is empty and not focused. */
  shortcut?: string
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void
  className?: string
}) {
  return (
    <div data-slot="search-input" className={cn("group/search relative w-full", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        className="h-8 pr-7 pl-8 text-[13px]"
        aria-label={placeholder}
        aria-keyshortcuts={shortcut}
        {...VERBATIM}
      />
      {value ? (
        <button type="button" aria-label="Clear search" onClick={() => onChange("")} className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
          <X className="size-3.5" />
        </button>
      ) : (
        shortcut && <Kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 group-focus-within/search:hidden">{shortcut}</Kbd>
      )}
    </div>
  )
}
