import { yaml } from "@codemirror/lang-yaml"
import CodeMirror, { EditorView } from "@uiw/react-codemirror"
import { useDarkMode } from "@/hooks/use-dark-mode"
import { cn } from "@/lib/utils"

const extensions = [yaml(), EditorView.lineWrapping]

/** A YAML editor. Read-only when no `onChange` is given. `height="100%"` fills a sized parent. */
export function YamlEditor({
  value,
  onChange,
  height = "480px",
  className,
}: {
  value: string
  onChange?: (v: string) => void
  height?: string
  className?: string
}) {
  const dark = useDarkMode()
  return (
    <div className={cn("overflow-hidden rounded-lg border text-[12.5px] [&_.cm-editor]:outline-none", className)}>
      {/* Its wrapper fills this box, so a `height` of 100% fills it too. */}
      <CodeMirror
        className="h-full"
        value={value}
        height={height}
        theme={dark ? "dark" : "light"}
        extensions={extensions}
        editable={!!onChange}
        readOnly={!onChange}
        onChange={onChange}
        basicSetup={{ foldGutter: true, highlightActiveLine: !!onChange, highlightActiveLineGutter: !!onChange }}
      />
    </div>
  )
}
