import { Clock } from "lucide-react"
import { useState } from "react"
import { TIME_RANGES, useTimeRangeControls } from "@/app/timeRange"
import { PickerMenu } from "@/components/molecules/PickerMenu"
import { useKeyShortcut } from "@/lib/useKeyShortcut"

const RANGE_KEY = "m"

/**
 * The top bar's time range, beside the scope: what every metric on screen is
 * looked at over. Only there while something on screen shows metrics; M
 * opens it.
 */
export function TimeRangePicker() {
  const { range, setRange, used } = useTimeRangeControls()
  const [open, setOpen] = useState(false)
  useKeyShortcut(RANGE_KEY, () => setOpen(true), used)
  if (!used) return null
  return (
    <PickerMenu
      label="Time range"
      icon={<Clock className="size-3.5" />}
      value={range.key}
      display={range.label}
      options={TIME_RANGES.map((r) => ({ value: r.key, label: r.label, keywords: [r.label] }))}
      onChange={setRange}
      open={open}
      onOpenChange={setOpen}
      tooltip="Time range of the metrics on screen"
      shortcut={RANGE_KEY.toUpperCase()}
      placeholder="Find a range…"
    />
  )
}
