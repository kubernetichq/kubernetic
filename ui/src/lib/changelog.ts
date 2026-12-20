import raw from "../../../CHANGELOG.md?raw"

/**
 * CHANGELOG.md, the one source of Kubernetic's release notes, as the build
 * bundles it: the version a binary embeds holds every version's notes up to
 * its own, so "What's new" asks nothing of the network. Its format is Keep a
 * Changelog's, which `backend/changelog` checks (its test reads the file):
 * `## [X.Y.Z] - YYYY-MM-DD` sections, newest first, an optional paragraph,
 * then `### Added`, `### Changed`… each a list whose items wrap onto indented
 * lines. "Unreleased" is left out: only what was released is told.
 */

/** A paragraph, or a list whose items are each one line of Markdown. */
export type ChangeBlock = { type: "p"; text: string } | { type: "ul"; items: string[] }

/** What is under one `###` heading (`kind`), or before the first (no kind: the version's own words). */
export interface ChangeGroup {
  kind?: string
  blocks: ChangeBlock[]
}

export interface Release {
  /** X.Y.Z. */
  version: string
  /** YYYY-MM-DD. */
  date: string
  groups: ChangeGroup[]
}

const HEADING = /^## \[([^\]]+)\](?: - (\d{4}-\d{2}-\d{2}))?\s*$/
const LINK_DEF = /^\[[^\]]+\]: \S+\s*$/

/** A section's lines as groups of paragraphs and lists, each wrapped line joined to the one it continues. */
function groupsOf(lines: string[]): ChangeGroup[] {
  const groups: ChangeGroup[] = [{ blocks: [] }]
  let block: ChangeBlock | undefined
  for (const line of lines) {
    const group = groups[groups.length - 1]
    const kind = line.match(/^###\s+(.*\S)\s*$/)
    if (kind) {
      groups.push({ kind: kind[1], blocks: [] })
      block = undefined
    } else if (line.trim() === "") {
      // A blank line ends a paragraph; a list goes on past one, as long as an item follows.
      if (block?.type === "p") block = undefined
    } else if (/^[-*]\s+/.test(line)) {
      const item = line.replace(/^[-*]\s+/, "").trim()
      if (block?.type === "ul") block.items.push(item)
      else group.blocks.push((block = { type: "ul", items: [item] }))
    } else if (block?.type === "ul" && /^\s/.test(line)) {
      block.items[block.items.length - 1] += ` ${line.trim()}`
    } else if (block?.type === "p") {
      block.text += ` ${line.trim()}`
    } else {
      group.blocks.push((block = { type: "p", text: line.trim() }))
    }
  }
  return groups.filter((g) => g.blocks.length > 0)
}

/** The released versions of a changelog, newest first. */
export function parseChangelog(text: string): Release[] {
  const sections: { version: string; date: string; lines: string[] }[] = []
  let body: string[] | undefined
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const h = line.match(HEADING)
    if (h) {
      // Unreleased, undated, is skipped to the next heading.
      body = h[2] ? [] : undefined
      if (body) sections.push({ version: h[1], date: h[2], lines: body })
    } else if (body && !LINK_DEF.test(line)) {
      body.push(line)
    }
  }
  return sections.map((s) => ({ version: s.version, date: s.date, groups: groupsOf(s.lines) }))
}

let bundled: Release[] | undefined

/** The changelog this build bundles, parsed once. */
export function changelog(): Release[] {
  return (bundled ??= parseChangelog(raw))
}

/** A release's version as numbers: X.Y.Z or vX.Y.Z, nothing after (a build between tags isn't one). */
export function releaseVersion(v: string | null | undefined): [number, number, number] | undefined {
  const m = v?.match(/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined
}

/** Orders two versions of releases: negative when a is older. */
export function compareVersions(a: [number, number, number], b: [number, number, number]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
}

/**
 * The releases "What's new" shows first, and those behind "Show earlier
 * versions". Since a version (the one last seen): every one after it, up to
 * the one running, so a version skipped is told too. Else, the one running
 * alone (or the newest, for a build that is no release). Versions newer than
 * the one running, which a changelog it bundles never has, are left out.
 */
export function whatsNew(releases: Release[], running: string, since?: string): { recent: Release[]; earlier: Release[] } {
  const run = releaseVersion(running)
  const upTo = run ? releases.filter((r) => { const v = releaseVersion(r.version); return v && compareVersions(v, run) <= 0 }) : releases
  const from = releaseVersion(since)
  const split = from
    ? upTo.findIndex((r) => { const v = releaseVersion(r.version); return !v || compareVersions(v, from) <= 0 })
    : Math.min(1, upTo.length)
  const at = split < 0 ? upTo.length : split
  return { recent: upTo.slice(0, at), earlier: upTo.slice(at) }
}
