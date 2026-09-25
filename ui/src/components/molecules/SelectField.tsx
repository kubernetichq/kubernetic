import type { ReactNode } from "react"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"

export interface SelectOption {
  value: string
  label: ReactNode
  disabled?: boolean
}

/** Radix Select can't hold "" as a value; it is mapped to a sentinel internally. */
const EMPTY = "__empty__"

export function SelectField({
  id,
  describedBy,
  label,
  value,
  options,
  onChange,
  placeholder = "Select…",
  disabled,
  className,
}: {
  id?: string
  /** The id of the text describing it: its help, or its error. */
  describedBy?: string
  label?: string
  value: string | undefined
  options: SelectOption[]
  onChange: (v: string) => void
  placeholder?: string
  disabled?: boolean
  className?: string
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      {label && (
        <Label htmlFor={id} className="text-xs text-muted-foreground">
          {label}
        </Label>
      )}
      <Select value={value === undefined ? undefined : value || EMPTY} onValueChange={(v) => onChange(v === EMPTY ? "" : v)} disabled={disabled}>
        <SelectTrigger id={id} aria-describedby={describedBy} className="w-full min-w-0 text-[13px]">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value || EMPTY} value={o.value || EMPTY} disabled={o.disabled} className="text-[13px]">
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
