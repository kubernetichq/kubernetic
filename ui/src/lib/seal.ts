// Sealing values for a Sealed Secrets controller, in the browser, as
// `kubeseal` does on a machine: each is encrypted with the controller's
// public certificate, which only that controller can undo. So a value typed
// in a form goes nowhere in the clear: not to the portal, nor the cluster.
//
// The format is Sealed Secrets' own (`pkg/crypto`, HybridEncrypt): the length
// of what follows in 2 bytes, an AES-256 key encrypted with RSA-OAEP
// (SHA-256) under a label saying where the value may be used, then the value
// with AES-GCM. The nonce is all zeros, as each key encrypts one value.

import type { K8sObject } from "@/api/types"

/** Where a sealed value opens: in a Secret of its own name and namespace, any of its namespace, or any at all. */
export type SealScope = "strict" | "namespace-wide" | "cluster-wide"

export const SEAL_SCOPES: { value: SealScope; label: string; help: string }[] = [
  { value: "strict", label: "Strict", help: "Opens only under this name, in this namespace." },
  { value: "namespace-wide", label: "Namespace-wide", help: "Opens under any name in this namespace." },
  { value: "cluster-wide", label: "Cluster-wide", help: "Opens under any name, in any namespace." },
]

const scopeAnnotation = (scope: SealScope) => `sealedsecrets.bitnami.com/${scope}`

/** A SealedSecret's scope, as its controller reads it. */
export function sealScopeOf(obj: K8sObject | undefined): SealScope {
  const on = (s: SealScope) => obj?.metadata?.annotations?.[scopeAnnotation(s)] === "true"
  return on("cluster-wide") ? "cluster-wide" : on("namespace-wide") ? "namespace-wide" : "strict"
}

/** One key of a SealedSecret in a form. */
export interface SealedEntry {
  key: string
  /** As typed, to be sealed; it never leaves the form. */
  text?: string
  /** What the object already has: nobody can read it here, only keep it, replace it or take it out. */
  kept?: string
}

/** What a `sealed` field holds. */
export interface SealedValue {
  scope: SealScope
  entries: SealedEntry[]
  /** The controller picked, `namespace/name`, where a cluster has several. */
  controller?: string
  /** A certificate given by hand, where no controller can be asked for its own. */
  certificate?: string
}

/** What the manifests read of a `sealed` field: ciphertext, and the annotations that say its scope. */
export interface SealedOutput {
  encryptedData: Record<string, string>
  annotations: Record<string, string>
}

export function sealedOutput(value: SealedValue, sealed: (e: SealedEntry) => string | undefined): SealedOutput {
  return {
    encryptedData: Object.fromEntries(value.entries.flatMap((e) => {
      const v = e.text === undefined ? e.kept : sealed(e)
      return e.key && v !== undefined ? [[e.key, v]] : []
    })),
    annotations: value.scope === "strict" ? {} : { [scopeAnnotation(value.scope)]: "true" },
  }
}

/** A SealedSecret as a `sealed` field holds it, for an edit. */
export function sealedValueOf(obj: K8sObject | undefined): SealedValue {
  const data = (obj?.spec?.encryptedData ?? {}) as Record<string, unknown>
  return { scope: sealScopeOf(obj), entries: Object.entries(data).map(([key, v]) => ({ key, kept: String(v) })) }
}

export const emptySealedValue = (): SealedValue => ({ scope: "strict", entries: [{ key: "", text: "" }] })

/** What a Secret's keys may be. */
const SECRET_KEY = /^[-._a-zA-Z0-9]+$/

/** What is wrong with a `sealed` field, if anything. */
export function sealedError(value: SealedValue | undefined, required?: boolean): string | undefined {
  const entries = value?.entries ?? []
  if (required && !entries.length) return "Add at least one key."
  for (const e of entries) {
    if (!e.key) return "Every value needs a key."
    if (!SECRET_KEY.test(e.key) || e.key.length > 253) return `"${e.key}" can't be a Secret's key: letters, digits, dashes, underscores and dots only.`
    if (e.text === "") return `${e.key} has no value.`
  }
  const twice = entries.find((e, i) => entries.findIndex((x) => x.key === e.key) !== i)
  return twice && `${twice.key} is there twice.`
}

// ------------------------------------------------------------------ the certificate

interface Der { tag: number; body: Uint8Array<ArrayBuffer>; whole: Uint8Array<ArrayBuffer> }

/** The DER values that follow each other in `bytes`. */
function der(bytes: Uint8Array<ArrayBuffer>): Der[] {
  const out: Der[] = []
  let at = 0
  while (at < bytes.length) {
    const start = at
    const tag = bytes[at++]
    let length = bytes[at++]
    if (length > 0x80) {
      const n = length & 0x7f
      length = 0
      for (let i = 0; i < n; i++) length = length * 256 + bytes[at++]
    }
    if (!(length >= 0) || at + length > bytes.length) throw new Error("truncated")
    out.push({ tag, body: bytes.slice(at, at + length), whole: bytes.slice(start, at + length) })
    at += length
  }
  return out
}

/** An ASN.1 UTCTime (0x17, two digits of year) or GeneralizedTime. */
function derTime({ tag, body }: Der): Date {
  const s = new TextDecoder().decode(body)
  const year = tag === 0x17 ? (Number(s.slice(0, 2)) < 50 ? "20" : "19") + s.slice(0, 2) : s.slice(0, 4)
  const rest = s.slice(tag === 0x17 ? 2 : 4)
  return new Date(`${year}-${rest.slice(0, 2)}-${rest.slice(2, 4)}T${rest.slice(4, 6)}:${rest.slice(6, 8)}:${rest.slice(8, 10)}Z`)
}

export interface SealingCertificate {
  /** Its public key, as WebCrypto imports one (SubjectPublicKeyInfo). */
  spki: Uint8Array<ArrayBuffer>
  notAfter: Date
}

const NOT_ONE = "This isn't a certificate: paste all of it, from -----BEGIN CERTIFICATE----- on."

/** Reads the first certificate in `pem`. Throws, saying so, where there is none. */
export function parseCertificate(pem: string): SealingCertificate {
  const base64 = /-----BEGIN CERTIFICATE-----([^-]+)-----END CERTIFICATE-----/.exec(pem)?.[1]
  if (!base64) throw new Error(NOT_ONE)
  try {
    const bytes = Uint8Array.from(atob(base64.replace(/\s/g, "")), (c) => c.charCodeAt(0))
    // Certificate → tbsCertificate: [version,] serial, algorithm, issuer, validity, subject, public key.
    const fields = der(der(der(bytes)[0].body)[0].body)
    const [, , , validity, , key] = fields[0].tag === 0xa0 ? fields.slice(1) : fields
    const notAfter = derTime(der(validity.body)[1])
    if (Number.isNaN(notAfter.getTime())) throw new Error("no end")
    return { spki: key.whole, notAfter }
  } catch {
    throw new Error(NOT_ONE)
  }
}

// ------------------------------------------------------------------ sealing

/** What ties a sealed value to where it may be opened. */
export function sealLabel(scope: SealScope, namespace: string, name: string): string {
  return scope === "cluster-wide" ? "" : scope === "namespace-wide" ? namespace : `${namespace}/${name}`
}

/** Seals one value, in base64, as a SealedSecret's `encryptedData` has it. */
export async function seal(cert: SealingCertificate, text: string, label: string): Promise<string> {
  // Browsers keep it from pages served over plain HTTP, but for this machine's own.
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error("This browser only encrypts on a page served over HTTPS, or from localhost. Open the portal that way to seal values.")
  const utf8 = new TextEncoder()
  let publicKey: CryptoKey
  try {
    publicKey = await subtle.importKey("spki", cert.spki, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"])
  } catch {
    throw new Error("The certificate's key isn't an RSA one, which Sealed Secrets needs.")
  }
  const session = crypto.getRandomValues(new Uint8Array(32))
  const key = new Uint8Array(await subtle.encrypt({ name: "RSA-OAEP", label: utf8.encode(label) }, publicKey, session))
  const aes = await subtle.importKey("raw", session, "AES-GCM", false, ["encrypt"])
  const value = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: new Uint8Array(12) }, aes, utf8.encode(text)))
  const out = new Uint8Array(2 + key.length + value.length)
  out.set([key.length >> 8, key.length & 0xff])
  out.set(key, 2)
  out.set(value, 2 + key.length)
  let bin = ""
  for (const b of out) bin += String.fromCharCode(b)
  return btoa(bin)
}
