import { useMemo } from "react"
import { TruncatedText } from "@/components/atoms/TruncatedText"
import { DataTable } from "./DataTable"

interface Entry {
  key: string
  value: string
}

/** An object's labels or annotations, a row per key: searched, sorted and scrolled as any list. */
export function MetadataTable({ entries, noun }: { entries: Record<string, string> | undefined; noun: string }) {
  const rows = useMemo(
    () =>
      Object.entries(entries ?? {})
        .map(([key, value]) => ({ key, value }))
        .sort((a, b) => a.key.localeCompare(b.key)),
    [entries],
  )
  return (
    <DataTable<Entry>
      rows={rows}
      getRowId={(e) => e.key}
      pageSize={10}
      searchText={(e) => `${e.key}=${e.value}`}
      empty={<p className="py-6 text-center text-sm text-muted-foreground">This object has no {noun}.</p>}
      columns={[
        { id: "key", header: "Key", sortValue: (e) => e.key, cell: (e) => <TruncatedText text={e.key} className="font-mono text-xs" /> },
        { id: "value", header: "Value", sortValue: (e) => e.value, cell: (e) => <TruncatedText text={e.value} className="font-mono text-xs text-muted-foreground" /> },
      ]}
    />
  )
}
