import type { Widget } from "@/api/idp"
import { CapacityWidget } from "./CapacityWidget"
import { CardsWidget } from "./CardsWidget"
import { ChartWidget } from "./ChartWidget"
import { DetailWidget } from "./DetailWidget"
import { FilterWidget } from "./FilterWidget"
import { FormWidget } from "./FormWidget"
import { LogsWidget } from "./LogsWidget"
import { MarkdownWidget } from "./MarkdownWidget"
import { StatWidget } from "./StatWidget"
import { TableWidget } from "./TableWidget"
import { TimeseriesWidget } from "./TimeseriesWidget"
import { TreeWidget } from "./TreeWidget"
import { WidgetFrame } from "./WidgetFrame"

export function WidgetRenderer({ widget }: { widget: Widget }) {
  switch (widget.type) {
    case "stat":
      return <StatWidget widget={widget} />
    case "table":
      return <TableWidget widget={widget} />
    case "chart":
      return <ChartWidget widget={widget} />
    case "cards":
      return <CardsWidget widget={widget} />
    case "filter":
      return <FilterWidget widget={widget} />
    case "markdown":
      return <MarkdownWidget widget={widget} />
    case "form":
      return <FormWidget widget={widget} />
    case "detail":
      return <DetailWidget widget={widget} />
    case "capacity":
      return <CapacityWidget widget={widget} />
    case "tree":
      return <TreeWidget widget={widget} />
    case "timeseries":
      return <TimeseriesWidget widget={widget} />
    case "logs":
      return <LogsWidget widget={widget} />
    default:
      return (
        <WidgetFrame title={(widget as Widget).title}>
          <p className="text-sm text-muted-foreground">Unknown widget type “{(widget as { type: string }).type}”.</p>
        </WidgetFrame>
      )
  }
}
