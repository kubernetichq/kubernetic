import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, userEvent, within } from "storybook/test"
import { parseChangelog } from "@/lib/changelog"
import { WhatsNewDialog } from "./WhatsNewDialog"

// An invented changelog, in CHANGELOG.md's format, read by the same parser.
const RELEASES = parseChangelog(`# Changelog

## [Unreleased]

### Added

- Not released yet: never shown.

## [5.3.0] - 2027-02-10

### Added

- **Example widgets.** A Page can show an example widget, with its own
  columns and a filter that wraps onto a second line.

### Fixed

- The example list keeps its place when a row changes.

## [5.2.0] - 2027-01-20

A version about examples, in a paragraph of its own
that wraps too.

### Changed

- Example tables open the details panel on Space.
- Example names show whole on hover, with \`code\` and a [link](https://example.com).

## [5.1.0] - 2026-12-15

### Added

- The first example release.

## [5.0.0] - 2026-11-01

### Added

- An older example release.

[Unreleased]: https://example.com/compare/v5.3.0...HEAD
[5.3.0]: https://example.com/releases/tag/v5.3.0
`)

/**
 * What's new, from the changelog the build bundles. On the first start on a
 * newer version, it opens by itself with every version since the one this
 * browser last ran (`since`), so a skipped one is told too; from the user
 * menu or About, with the version running. The rest of the history follows
 * behind "Show earlier versions", in the same scroll.
 */
const meta = {
  title: "Organisms/WhatsNewDialog",
  component: WhatsNewDialog,
  args: { open: true, onOpenChange: () => {}, releases: RELEASES, running: "v5.3.0" },
} satisfies Meta<typeof WhatsNewDialog>
export default meta
type Story = StoryObj<typeof meta>

/** Upgraded from 5.1.0 to 5.3.0, skipping 5.2.0: both are new. */
export const SkippedVersion: Story = { args: { since: "5.1.0" } }

/** Upgraded from the version just before: only the one running is new. */
export const AfterUpgrade: Story = { args: { since: "5.2.0" } }

/** Opened from the user menu or About: the version running, the rest behind the button. */
export const FromMenu: Story = {}

/** "Show earlier versions" clicked: the whole history in one scroll. */
export const EarlierShown: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole("button", { name: "Show earlier versions" }))
    await expect(await body.findByText("An older example release.")).toBeInTheDocument()
  },
}

/** A build that is no release (from source, between tags): the newest version first. */
export const Development: Story = { args: { running: "v5.3.0-4-gabc1234" } }
