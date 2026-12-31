import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import type { DraftMode } from "@/hooks/use-object-draft"

/** Shows a Secret's text as its values, decoded, or as its whole manifest. */
export function SecretModeToggle({ mode, onChange, editable, disabled }: { mode: DraftMode; onChange: (mode: DraftMode) => void; editable: boolean; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <ToggleGroup type="single" variant="outline" size="sm" aria-label="Show as" value={mode} disabled={disabled} onValueChange={(m) => m && m !== mode && onChange(m as DraftMode)}>
        <ToggleGroupItem value="values">Values</ToggleGroupItem>
        <ToggleGroupItem value="manifest">Manifest</ToggleGroupItem>
      </ToggleGroup>
      <span className="text-xs text-muted-foreground">
        {mode === "manifest" ? "The whole object, its values in base64." : `Every key and its value, decoded.${editable ? " Saving encodes them; a key you take out is removed." : ""}`}
      </span>
    </div>
  )
}
