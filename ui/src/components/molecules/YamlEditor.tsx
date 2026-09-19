import { yaml } from "@codemirror/lang-yaml"
import CodeMirror, { EditorView } from "@uiw/react-codemirror"
import { useEffect, useState } from "react"
import { cn } from "@/lib/utils"

function useDarkMode() {
  const [dark, setDark] = useState(() => typeof document !== "undefined" && document.documentElement.classList.contains("dark"))
  useEffect(() => {
    const el = document.documentElement
    const obs = new MutationObserver(() => setDark(el.classList.contains("dark")))
    obs.observe(el, { attributes: true, attributeFilter: ["class"] })
    return () => obs.disconnect()
  }, [])
  return dark
}

const extensions = [yaml(), EditorView.lineWrapping]

/** A YAML editor. Read-only when no `onChange` is given. */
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
      <CodeMirror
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
