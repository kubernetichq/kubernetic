import type { DetailWidget as DetailWidgetSpec } from "@/api/idp"
import { HUB_CLUSTER } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { EmptyState } from "@/components/atoms/EmptyState"
import { KeyValueList } from "@/components/molecules/KeyValueList"
import { parseApiVersion } from "@/lib/k8s"
import { useDiscovery } from "@/api/hooks"
import { CellValue } from "../CellValue"
import { useBound } from "./pageState"
import { WidgetFrame } from "./WidgetFrame"

/** Shows fields of one object, usually another widget's `selectedRow`. */
export function DetailWidget({ widget }: { widget: DetailWidgetSpec }) {
  const { value, missing } = useBound(widget.source)
  const obj = !missing.length && value && typeof value === "object" ? (value as ClusterObject) : undefined
  const discovery = useDiscovery(obj?.$cluster ?? HUB_CLUSTER)
  const t = obj && discovery.data?.find((x) => x.group === parseApiVersion(obj.apiVersion).group && x.kind === obj.kind)
  const type = t && obj ? { cluster: obj.$cluster, group: t.group, version: t.version, resource: t.resource } : undefined
  return (
    <WidgetFrame title={widget.title} description={widget.description}>
      {obj ? (
        <KeyValueList items={widget.fields.map((f) => ({ label: f.header, value: <CellValue column={f} obj={obj} type={type} /> }))} />
      ) : (
        <EmptyState icon="circle-help" title="Nothing selected" description={widget.emptyText} />
      )}
    </WidgetFrame>
  )
}
