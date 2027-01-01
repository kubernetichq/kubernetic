import { Kbd } from "@/components/atoms/Kbd"
import { MOD } from "@/lib/platform"

/** The foot of a search (⌘K, ⌘/): what the keys do, in view however long its list is, and the way to the other one. */
export function SearchFooter({ other, letter, onOther }: { other: string; letter: string; onOther: () => void }) {
  return (
    <div className="-mx-1 mt-1 -mb-1 flex items-center gap-4 border-t px-3 py-2 text-xs text-muted-foreground">
      <span className="flex items-center gap-1.5">
        <Kbd>↵</Kbd> Open
      </span>
      <button
        type="button"
        tabIndex={0}
        className="flex items-center gap-1.5 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        onClick={onOther}
        // Its own Enter, not the selected result's.
        onKeyDown={(e) => e.key === "Enter" && e.stopPropagation()}
      >
        {other}
        <span className="flex gap-1">
          <Kbd>{MOD}</Kbd>
          <Kbd>{letter}</Kbd>
        </span>
      </button>
    </div>
  )
}
