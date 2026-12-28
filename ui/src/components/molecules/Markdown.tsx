import { Fragment, type ReactNode } from "react"
import { cn } from "@/lib/utils"

// A deliberately small Markdown subset for Page text: headings, paragraphs,
// lists, **bold**, `code`, ``` fenced code and [links](url). Anything else
// renders as text.

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g

function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>
    if (part.startsWith("`") && part.endsWith("`")) return <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[12px]">{part.slice(1, -1)}</code>
    const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/)
    if (link) {
      const safe = /^(https?:|\/|#)/.test(link[2]) ? link[2] : "#"
      return (
        <a key={i} href={safe} className="font-medium text-primary underline underline-offset-4" target={safe.startsWith("http") ? "_blank" : undefined} rel="noreferrer">
          {link[1]}
        </a>
      )
    }
    return <Fragment key={i}>{part}</Fragment>
  })
}

/** One line of that subset's inline Markdown: **bold**, `code` and [links](url). */
export function MarkdownInline({ text }: { text: string }) {
  return <>{inline(text)}</>
}

/** Code between ``` lines, blank lines and all; `split` puts it at the odd places. */
const FENCED = /^```.*\n([\s\S]*?)\n```[ \t]*$/m

export function Markdown({ content, className }: { content: string; className?: string }) {
  const parts = content.trim().split(FENCED)
  if (parts.length > 1) {
    return (
      <div className={cn("flex flex-col gap-2", className)}>
        {parts.map((part, i) => {
          if (!part.trim()) return null
          return i % 2 ? <pre key={i} className="overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-xs leading-5">{part.trimEnd()}</pre> : <Markdown key={i} content={part} />
        })}
      </div>
    )
  }
  const blocks = content.trim().split(/\n\s*\n/)
  return (
    <div className={cn("flex flex-col gap-2 text-sm leading-6 select-text", className)}>
      {blocks.map((block, i) => {
        const lines = block.split("\n")
        const h = block.match(/^(#{1,4})\s+(.*)$/m)
        if (h && lines.length === 1) {
          const size = ["text-xl", "text-lg", "text-base", "text-sm"][h[1].length - 1]
          return <p key={i} className={cn("font-semibold tracking-tight", size)} role="heading" aria-level={h[1].length}>{inline(h[2])}</p>
        }
        if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
          return (
            <ul key={i} className="ml-5 list-disc">
              {lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*[-*]\s+/, ""))}</li>)}
            </ul>
          )
        }
        return (
          <div key={i}>
            {lines.map((l, j) => {
              const hh = l.match(/^(#{1,4})\s+(.*)$/)
              if (hh) return <p key={j} className="text-base font-semibold tracking-tight">{inline(hh[2])}</p>
              return <p key={j} className="text-muted-foreground [&_strong]:text-foreground">{inline(l)}</p>
            })}
          </div>
        )
      })}
    </div>
  )
}
