import { useState } from "react"
import type { ActionSpec } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { YesNo } from "@/components/atoms/YesNo"
import { ResourceActions, type ActionTarget } from "./ResourceActions"

/**
 * A yes or no that the view's actions change (`ActionSpec.toggles`: a
 * CronJob's Suspend): a checkbox to click, which asks to run the one that
 * turns it over. It is ticked only once the object says so, never by the
 * click. The actions, and the object of a row that is only its metadata, are
 * there from the first click on.
 */
export function ToggleCell({ header, value, obj, target, partial, actions }: { header: string; value: unknown; obj: ClusterObject; target: ActionTarget; partial?: boolean; actions: ActionSpec[] }) {
  const [asked, setAsked] = useState(0)
  return (
    <>
      <button
        type="button"
        role="checkbox"
        aria-checked={/^true$/i.test(String(value))}
        aria-label={`${header}: ${obj.metadata.name}`}
        // Not a tab stop, as a row's menu isn't: in a table the rows are what Tab walks, and the same actions are in the menu.
        tabIndex={-1}
        onClick={() => setAsked((n) => n + 1)}
        // A bigger target than the box, which stays where one that is only read is.
        className="-m-1.5 inline-flex cursor-pointer rounded-md p-1.5 align-middle hover:bg-muted focus-visible:ring-2 [&>span]:hover:border-foreground"
      >
        <YesNo value={value} />
      </button>
      {asked > 0 && <ResourceActions variant="toggle" request={asked} target={target} obj={obj} partial={partial} actions={actions} allowDelete={false} allowEdit={false} />}
    </>
  )
}
