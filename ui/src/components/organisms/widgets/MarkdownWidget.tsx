import type { MarkdownWidget as MarkdownWidgetSpec } from "@/api/idp"
import { Markdown } from "@/components/molecules/Markdown"
import { useBound } from "./pageState"
import { WidgetFrame } from "./WidgetFrame"

export function MarkdownWidget({ widget }: { widget: MarkdownWidgetSpec }) {
  const { value } = useBound(widget.content)
  return (
    <WidgetFrame title={widget.title} bare={!widget.title} className={!widget.title ? "py-1" : undefined}>
      <Markdown content={String(value ?? "")} />
    </WidgetFrame>
  )
}
