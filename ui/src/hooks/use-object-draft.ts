import { useMemo, useState } from "react"
import { parse, stringify } from "yaml"
import type { ClusterObject, K8sObject } from "@/api/types"
import { isSecret } from "@/lib/path"
import { secretText, withSecretText } from "@/lib/secretText"

/** What an editor's text is: the whole object, or a Secret's values alone, decoded. */
export type DraftMode = "manifest" | "values"

/** A text to edit, and the object it says the values of (`values`: the text leaves out the rest). */
interface Draft {
  mode: DraftMode
  text: string
  base: K8sObject
}

/** The object as the cluster has it, and as it is saved: no client-side fields. */
function withoutClientFields(obj: K8sObject): K8sObject {
  const { $cluster: _c, $builtIn: _b, $cells: _l, $printedAt: _p, ...rest } = obj as ClusterObject
  void _c
  void _b
  void _l
  void _p
  return rest as K8sObject
}

function draftOf(mode: DraftMode, obj: K8sObject): Draft {
  const base = withoutClientFields(obj)
  return { mode, base, text: mode === "values" ? secretText(base) : stringify(base, { lineWidth: 0 }) }
}

/**
 * The text of `obj` to read or edit: its YAML, as `kubectl get -o yaml` prints
 * it, or, for a Secret, its values decoded (`lib/secretText.ts`), which it
 * opens on. Follows `obj` until edited, then keeps the version it was edited
 * from, whose resourceVersion makes a save conflict with a later change.
 */
export function useObjectDraft(obj: ClusterObject) {
  const [mode, setMode] = useState<DraftMode>(isSecret(obj) ? "values" : "manifest")
  const [edited, setEdited] = useState<Draft>()
  const [modeError, setModeError] = useState<string>()
  // What a save returned, until `obj`, still the version before it, is updated.
  const [saved, setSaved] = useState<{ result: ClusterObject; over: ClusterObject }>()
  const current = saved?.over === obj ? saved.result : obj
  const live = useMemo(() => {
    try {
      return draftOf(mode, current)
    } catch {
      // Values that can't be read: the manifest shows them as they are.
      return draftOf("manifest", current)
    }
  }, [mode, current])
  const draft = edited ?? live

  let parsed: K8sObject | undefined
  let parseError: string | undefined
  try {
    parsed = draft.mode === "values" ? withSecretText(draft.base, draft.text) : parse(draft.text)
  } catch (e) {
    parseError = (e as Error).message
  }

  return {
    mode: draft.mode,
    text: draft.text,
    /** What saving writes; nothing while the text can't be read. */
    parsed,
    error: parseError ?? modeError,
    dirty: !!edited,
    edit: (text: string) => {
      setEdited({ ...draft, text })
      setModeError(undefined)
    },
    /** Shows the same draft the other way, what was typed included. */
    show: (next: DraftMode) => {
      if (!parsed) return
      try {
        const shown = draftOf(next, edited ? parsed : current)
        if (edited) setEdited(shown)
        setMode(next)
        setModeError(undefined)
      } catch (e) {
        setModeError((e as Error).message)
      }
    },
    /**
     * Follows the object again after a save, from what it returned: never back
     * to the version before it. Call it from the render that saved, so an
     * update that came first is shown instead.
     */
    saved: (result: ClusterObject) => {
      setSaved({ result, over: obj })
      setEdited(undefined)
      setModeError(undefined)
    },
    /** Drops the edits, following the object again. */
    reset: () => {
      setEdited(undefined)
      setModeError(undefined)
    },
  }
}
