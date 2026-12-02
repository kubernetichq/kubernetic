import { Clock } from "lucide-react"
import { useState } from "react"
import { TIME_RANGES, useTimeRangeControls } from "@/app/timeRange"
import { PickerMenu } from "@/components/molecules/PickerMenu"
import { useKeyShortcut } from "@/lib/useKeyShortcut"

const RANGE_KEY = "m"

/**
 * The top bar's time range, beside the scope: what every metric on screen is
 * looked at over; M opens it. Always there, as the scope's pickers are, and
 * inert as they are (grayed out, closed, M doing nothing) while nothing on
 * screen shows metrics.
 */
export function TimeRangePicker() {
  const { range, setRange, used } = useTimeRangeControls()
  const [open, setOpen] = useState(false)
  useKeyShortcut(RANGE_KEY, () => setOpen(true), used)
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
      tooltip={used ? "Time range of the metrics on screen" : "Time range · not used on this screen"}
      readOnly={!used}
      shortcut={RANGE_KEY.toUpperCase()}
      placeholder="Find a range…"
    />
  )
}
