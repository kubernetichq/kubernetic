import { useEffect } from "react"
import { useResources } from "@/api/hooks"
import type { FieldSpec } from "@/api/idp"
import { blankItem, OPTIONAL_ITEM } from "@/components/molecules/FieldControl"
import { getPath } from "@/lib/path"
import { renderDeep, renderStrict } from "@/lib/template"
import { matchesWhere } from "@/lib/where"

type Values = Record<string, unknown>

/**
 * Fills a form's lists that are another object's own (`FieldSpec.itemsFrom`):
 * an item for each of its entries, again whenever those change (another object
 * picked, or that one edited), and none while it isn't picked or isn't there.
 */
export function useItemsFrom(fields: FieldSpec[], values: Values, fill: (values: Values) => void) {
  const lists = fields.filter((f) => f.itemsFrom)
  const refs = lists.map((f) => {
    const { value, missing } = renderStrict(f.itemsFrom!.object, { values })
    return missing.length ? undefined : value
  })
  const results = useResources(refs)
  const filled = JSON.stringify(
    Object.fromEntries(
      lists.flatMap((f, i) => {
        // Until it answers, what the form holds stays: an object read anew empties nothing.
        if (refs[i] && results[i].isPending) return []
        const entries = refs[i] ? getPath(results[i].data, f.itemsFrom!.path) : undefined
        return [[f.name, Array.isArray(entries) ? entries.filter((e) => matchesWhere(e, f.itemsFrom!.where)).map((e) => itemOf(f, e)) : []]]
      }),
    ),
  )
  useEffect(() => {
    if (filled !== "{}") fill(JSON.parse(filled) as Values)
    // `fill` only sets them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filled])
}

function itemOf(field: FieldSpec, entry: unknown): Values {
  const { item, optional } = field.itemsFrom!
  const start = renderDeep(item, entry)
  const may = optional === undefined ? undefined : getPath(entry, optional)
  return may !== undefined && may !== null && may !== false ? { ...start, [OPTIONAL_ITEM]: true } : blankItem(field.fields ?? [], start)
}
