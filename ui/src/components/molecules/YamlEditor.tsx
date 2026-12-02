import { yaml } from "@codemirror/lang-yaml"
import CodeMirror, { Decoration, EditorView, Prec, StateEffect, StateField, type DecorationSet, type Text } from "@uiw/react-codemirror"
import { useEffect, useRef } from "react"
import { useDarkMode } from "@/hooks/use-dark-mode"
import { changedLines } from "@/lib/lineDiff"
import { cn } from "@/lib/utils"

/** Marks lines (1-based, ascending) as just changed, or clears the mark. */
const flash = StateEffect.define<number[] | null>()

const flashLines = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, tr) {
    marks = marks.map(tr.changes)
    for (const e of tr.effects) {
      if (!e.is(flash)) continue
      if (!e.value) return Decoration.none
      const line = Decoration.line({ class: "cm-changed-line" })
      marks = Decoration.set(e.value.map((n) => line.range(tr.state.doc.line(n).from)))
    }
    return marks
  },
  provide: (f) => EditorView.decorations.from(f),
})

const flashTheme = EditorView.baseTheme({
  ".cm-changed-line": { backgroundColor: "color-mix(in oklab, var(--primary) 18%, transparent)", transition: "background-color 1s ease-out" },
})

// The card it is in shows through: the themes' own backgrounds (one dark's, a light white) are a colour of their own.
// Highest, so it wins over the theme's.
const onCard = Prec.highest(EditorView.theme({ "&": { backgroundColor: "transparent" }, ".cm-gutters": { backgroundColor: "transparent" } }))

const extensions = [yaml(), EditorView.lineWrapping, flashLines, flashTheme, onCard]

/**
 * Scrolls the editor's own scroller so line `n` is in its middle. Only that one:
 * CodeMirror's `scrollIntoView` scrolls every scroller around it too, the page's
 * (and, in the embedded demo, the page around the box), moving what the user is
 * looking at, the form, to show the YAML.
 */
function centerLine(v: EditorView, n: number) {
  const block = v.lineBlockAt(v.state.doc.line(n).from)
  const scroller = v.scrollDOM
  scroller.scrollTop = Math.max(0, block.top + block.height / 2 - scroller.clientHeight / 2)
}

/**
 * A YAML editor. Read-only when no `onChange` is given. `height="100%"` fills a sized parent.
 * `revealChanges`: when `value` changes from outside (not typed here), the editor scrolls to
 * the lines that changed and briefly highlights them, without taking focus or moving the page.
 */
export function YamlEditor({
  value,
  onChange,
  height = "480px",
  revealChanges,
  className,
}: {
  value: string
  onChange?: (v: string) => void
  height?: string
  revealChanges?: boolean
  className?: string
}) {
  const dark = useDarkMode()
  const view = useRef<EditorView>(undefined)
  const shown = useRef<Text>(undefined)
  const typed = useRef<string>(undefined)

  // Runs after CodeMirror's own effect has put `value` in the document.
  useEffect(() => {
    const v = view.current
    if (!v) return
    const prev = shown.current
    shown.current = v.state.doc
    if (!revealChanges || !prev || value === typed.current) return
    const lines = changedLines(prev.toJSON(), v.state.doc.toJSON())
    if (!lines.length) return
    v.dispatch({ effects: flash.of(lines) })
    centerLine(v, lines[0])
    const t = setTimeout(() => view.current?.dispatch({ effects: flash.of(null) }), 1500)
    return () => clearTimeout(t)
  }, [value, revealChanges])

  return (
    <div className={cn("overflow-hidden rounded-lg border bg-card text-[12.5px] [&_.cm-editor]:outline-none", className)}>
      {/* Its wrapper fills this box, so a `height` of 100% fills it too. */}
      <CodeMirror
        className="h-full"
        value={value}
        height={height}
        theme={dark ? "dark" : "light"}
        extensions={extensions}
        editable={!!onChange}
        readOnly={!onChange}
        onChange={
          onChange &&
          ((v) => {
            typed.current = v
            onChange(v)
          })
        }
        onCreateEditor={(v) => {
          view.current = v
          shown.current = v.state.doc
        }}
        basicSetup={{ foldGutter: true, highlightActiveLine: !!onChange, highlightActiveLineGutter: !!onChange }}
      />
    </div>
  )
}
