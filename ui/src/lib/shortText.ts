import type { K8sObject } from "@/api/types"

/** How much of a digest or a commit tells it from the others, as git shows it. */
const SHORT = 7

/**
 * An image by what is read of it, its name and tag: `ghcr.io/acme/api:v2.4.1`
 * → `api:v2.4.1`; one named by digest alone, `api@3f2a91c`. What is no image
 * reference stays as it is.
 */
export function shortImage(image: string): string {
  const m = /^(?:[\w.-]+(?::\d+)?\/)*([\w.-]+)(?::([\w.-]+))?(?:@sha256:([0-9a-f]{64}))?$/.exec(image.trim())
  if (!m) return image
  const [, name, tag, digest] = m
  return tag ? `${name}:${tag}` : digest ? `${name}@${digest.slice(0, SHORT)}` : name
}

/**
 * A source's revision by its branch or tag and a short commit or digest:
 * `refs/heads/main@sha1:3f2a91c…` → `main · 3f2a91c`, a commit alone →
 * `3f2a91c`. A version (`1.4.2`) stays as it is.
 */
export function shortRevision(revision: string): string {
  const m = /^(?:(.+?)[@/])?(?:sha(?:1|256|384|512):)?([0-9a-f]{40,128})$/.exec(revision.trim())
  const ref = (m ? m[1] : revision)?.replace(/^refs\/(heads|tags)\//, "")
  return m ? [ref, m[2].slice(0, SHORT)].filter(Boolean).join(" · ") : (ref ?? revision)
}

/** The labels a controller puts its template's hash in, and on the end of the names it makes of it. */
const HASH_LABELS = ["pod-template-hash", "rollouts-pod-template-hash"]

const ARGO = "workflows.argoproj.io"

/**
 * An object's name in two, what it was given and what was generated after it:
 * `payments-api` and `-7gvx8jt9rp-dbjf5`. The object itself says which is
 * which (`generateName`, its template's hash, a CronJob's run,
 * an Argo Workflow's step), so a name
 * someone wrote is never cut, whatever it ends with.
 */
export function splitName({ kind, metadata }: K8sObject): [given: string, generated: string] {
  const { name, generateName, labels, annotations, ownerReferences } = metadata
  let end = name.length
  if (generateName && name.startsWith(generateName)) end = generateName.replace(/-+$/, "").length
  // A CronJob names its Jobs after itself and when each was due, in minutes.
  const cron = kind === "Job" && ownerReferences?.find((r) => r.kind === "CronJob" && name.startsWith(`${r.name}-`) && /^\d+$/.test(name.slice(r.name.length + 1)))
  if (cron) end = cron.name.length
  // Argo names a step's pod itself, ending in the step's number: its ID, after the workflow's name.
  const workflow = labels?.[`${ARGO}/workflow`]
  const step = annotations?.[`${ARGO}/node-id`]
  const number = workflow && step?.startsWith(`${workflow}-`) ? step.slice(workflow.length) : undefined
  if (number && name.endsWith(number)) end = name.length - number.length
  for (const key of HASH_LABELS) {
    const hash = labels?.[key]
    if (hash && name.slice(0, end).endsWith(`-${hash}`)) end -= hash.length + 1
  }
  return end > 0 ? [name.slice(0, end), name.slice(end)] : [name, ""]
}
