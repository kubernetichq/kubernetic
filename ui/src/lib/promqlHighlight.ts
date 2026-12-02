/** What a piece of PromQL is, to color it: anything else (operators, brackets, spaces) is `punct`. */
export type PromToken = { kind: "function" | "keyword" | "label" | "metric" | "string" | "number" | "punct"; text: string }

const AGGREGATIONS = new Set(["sum", "min", "max", "avg", "group", "stddev", "stdvar", "count", "count_values", "bottomk", "topk", "quantile", "limitk", "limit_ratio"])
/** Words that take a list of label names in the parentheses after them. */
const LABEL_LISTS = new Set(["by", "without", "on", "ignoring", "group_left", "group_right"])
const KEYWORDS = new Set([...LABEL_LISTS, "bool", "offset", "and", "or", "unless", "atan2"])

const STRING = /^("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`[^`]*`?)/
// A duration (`60s`, `1h30m`) before a number, which would take its digits alone.
const DURATION = /^\d+(?:ms|[smhdwy])(?:\d+(?:ms|[smhdwy]))*/
const NUMBER = /^(?:0x[0-9a-fA-F]+|\d*\.?\d+(?:[eE][+-]?\d+)?|Inf\b|NaN\b)/
const IDENT = /^[a-zA-Z_:][a-zA-Z0-9_:]*/

/**
 * PromQL in pieces to color, as written (spaces kept): a reader's view, not
 * a parser's. A word is a function when parentheses follow it, a label name
 * inside braces or in the list after `by`/`without`/`on`…, a keyword when
 * PromQL reserves it, else a metric.
 */
export function promqlTokens(query: string): PromToken[] {
  const out: PromToken[] = []
  const push = (kind: PromToken["kind"], text: string) => {
    const last = out[out.length - 1]
    if (last && last.kind === kind && kind === "punct") last.text += text
    else out.push({ kind, text })
  }
  let braces = 0
  // The depth of parentheses holding a label list, if in one; one opens after a word of `LABEL_LISTS`.
  let listDepth = -1
  let parens = 0
  let listNext = false
  let rest = query
  while (rest) {
    const s = STRING.exec(rest)
    const d = !s && DURATION.exec(rest)
    const n = !s && !d && NUMBER.exec(rest)
    const w = !s && !d && !n && IDENT.exec(rest)
    if (s) push("string", s[0])
    else if (d) push("number", d[0])
    else if (n) push("number", n[0])
    else if (w) {
      const word = w[0]
      const after = rest.slice(word.length).trimStart()
      if (braces > 0 || (listDepth >= 0 && parens === listDepth)) push("label", word)
      else if (KEYWORDS.has(word.toLowerCase())) {
        push("keyword", word)
        listNext = LABEL_LISTS.has(word.toLowerCase())
      } else if (after.startsWith("(") || AGGREGATIONS.has(word)) push("function", word)
      else push("metric", word)
    } else {
      const c = rest[0]
      if (c === "{") braces++
      else if (c === "}") braces = Math.max(0, braces - 1)
      else if (c === "(") {
        parens++
        if (listNext) listDepth = parens
        listNext = false
      } else if (c === ")") {
        if (parens === listDepth) listDepth = -1
        parens = Math.max(0, parens - 1)
      } else if (!/\s/.test(c)) listNext = false
      push("punct", c)
    }
    rest = rest.slice((s || d || n || w || [rest[0]])[0].length)
  }
  return out
}
