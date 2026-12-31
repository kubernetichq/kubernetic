import { Document, isMap, isScalar, parseDocument, Scalar, type ScalarTag } from "yaml"
import type { K8sObject } from "@/api/types"

/**
 * A Secret's values as one text, decoded: a flat YAML map, `key: value`, as
 * `kubectl modify-secret` edits them. A value of several lines (a certificate,
 * a file) is a `|` block, and one that isn't text (a keystore) is `!!binary`
 * and stays base64, so that nothing is lost by opening and saving it.
 *
 * Only for the two places a Secret's values are read: its YAML tab and an edit.
 */

const BINARY = "tag:yaml.org,2002:binary"

/** Leaves a `!!binary` value as its base64, which is what the Secret holds. */
const binaryTag: ScalarTag = { tag: BINARY, resolve: (s) => s.replace(/\s/g, "") }

function toBytes(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
}

function toBase64(text: string): string {
  let bin = ""
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b)
  return btoa(bin)
}

/** The text `base64` holds, or nothing if its bytes aren't UTF-8. */
function textOf(base64: string): string | undefined {
  const bytes = toBytes(base64)
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return undefined
  }
}

function binaryScalar(base64: string): Scalar {
  const node = new Scalar(base64)
  node.tag = BINARY
  return node
}

function textScalar(text: string): Scalar {
  const node = new Scalar(text)
  // A block that starts with a line of only spaces, or is all blank, doesn't read back as written.
  if (/^\s+$|^\s*[ \t]\n/.test(text)) node.type = Scalar.QUOTE_DOUBLE
  return node
}

/** The Secret's values, decoded. Throws where `data` isn't what a Secret holds. */
export function secretText(secret: K8sObject): string {
  // Quotes what YAML 1.1 (kubectl's) reads as something else, too: `yes`, `1_000`, a date. So a value copied into a manifest stays text.
  const doc = new Document({}, { compat: "yaml-1.1" })
  const add = (key: string, value: Scalar) => doc.set(doc.createNode(key), value)
  // `stringData` is written over `data`, as the API server does.
  const plain = (secret.stringData ?? {}) as Record<string, unknown>
  for (const [key, value] of Object.entries((secret.data ?? {}) as Record<string, unknown>)) {
    if (key in plain) continue
    let text: string | undefined
    try {
      text = textOf(String(value ?? ""))
    } catch {
      throw new Error(`data.${key} is not base64`)
    }
    add(key, text === undefined ? binaryScalar(String(value)) : textScalar(text))
  }
  for (const [key, value] of Object.entries(plain)) add(key, textScalar(String(value ?? "")))
  if (!isMap(doc.contents) || !doc.contents.items.length) return ""
  return doc.toString({ lineWidth: 0 })
}

/**
 * `secret` with the values `text` says, encoded: a key left out is removed.
 * Every value is the text typed (`5432`, `true` and `0123` too, unquoted or
 * not). Throws, saying where, for what would not be saved as it reads.
 */
export function withSecretText(secret: K8sObject, text: string): K8sObject {
  // `failsafe`: no numbers, booleans or nulls, only strings.
  const doc = parseDocument(text, { schema: "failsafe", customTags: [binaryTag] })
  if (doc.errors.length) throw doc.errors[0]
  const data: [string, string][] = []
  if (doc.contents !== null && !(isScalar(doc.contents) && doc.contents.value === "")) {
    if (!isMap(doc.contents)) throw new Error("Write one `key: value` per line.")
    for (const { key, value } of doc.contents.items) {
      const name = isScalar(key) ? String(key.value) : String(key)
      if (value !== null && !isScalar(value)) throw new Error(`${name}: a value is text. Quote it, or put it on the lines below "${name}: |", indented.`)
      // `pass #1` reads as `pass`: YAML takes the rest for a comment.
      if (value?.comment) throw new Error(`${name}: what follows " #" is a comment and would not be saved. Quote the value if it is part of it.`)
      const v = String(value?.value ?? "")
      if (value?.tag === BINARY) {
        try {
          data.push([name, btoa(atob(v))])
        } catch {
          throw new Error(`${name}: a !!binary value is base64, and this isn't.`)
        }
      } else data.push([name, toBase64(v)])
    }
  }
  const { stringData: _s, ...rest } = secret
  void _s
  return { ...rest, data: Object.fromEntries(data) } as K8sObject
}
