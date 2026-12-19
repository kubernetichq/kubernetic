package changelog

import (
	"os"
	"strings"
	"testing"
)

const sample = `# Changelog

What changes.

## [Unreleased]

### Fixed

- A fix.

## [1.1.0] - 2026-02-01

About 1.1.0.

### Added

- A feature.

## [1.0.0] - 2026-01-01

### Added

- The start.

[Unreleased]: https://github.com/o/r/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/o/r/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/o/r/releases/tag/v1.0.0
`

func parse(t *testing.T, s string) *Changelog {
	t.Helper()
	c, err := Parse([]byte(s))
	if err != nil {
		t.Fatal(err)
	}
	return c
}

// The repository's own CHANGELOG.md is well-formed, and as Release writes
// it, so a release's commit changes only what it moves.
func TestRepositoryChangelog(t *testing.T) {
	data, err := os.ReadFile("../../CHANGELOG.md")
	if err != nil {
		t.Fatal(err)
	}
	c, err := Parse(data)
	if err != nil {
		t.Fatalf("CHANGELOG.md: %v", err)
	}
	if got := string(c.Bytes()); got != string(data) {
		t.Errorf("CHANGELOG.md isn't laid out as the release tool writes it: one blank line between blocks, links last in order. It writes:\n%s", got)
	}
}

func TestRoundTrip(t *testing.T) {
	if got := string(parse(t, sample).Bytes()); got != sample {
		t.Errorf("got\n%s\nwant\n%s", got, sample)
	}
}

func TestNotes(t *testing.T) {
	c := parse(t, sample)
	for version, want := range map[string]string{
		"v1.1.0":     "About 1.1.0.\n\n### Added\n\n- A feature.\n",
		"1.0.0":      "### Added\n\n- The start.\n",
		"Unreleased": "### Fixed\n\n- A fix.\n",
	} {
		got, err := c.Notes(version)
		if err != nil || got != want {
			t.Errorf("Notes(%s) = %q, %v; want %q", version, got, err, want)
		}
	}
	if _, err := c.Notes("v9.9.9"); err == nil {
		t.Error("Notes of a version with no section: no error")
	}
	if !c.Has("v1.0.0") || c.Has("v2.0.0") {
		t.Error("Has is wrong")
	}
}

func TestRelease(t *testing.T) {
	c := parse(t, sample)
	if err := c.Release("v1.2.0", "2026-03-01"); err != nil {
		t.Fatal(err)
	}
	got := string(c.Bytes())
	want := strings.NewReplacer(
		"## [Unreleased]\n\n### Fixed", "## [Unreleased]\n\n## [1.2.0] - 2026-03-01\n\n### Fixed",
		"compare/v1.1.0...HEAD", "compare/v1.2.0...HEAD",
		"[1.1.0]: https", "[1.2.0]: https://github.com/o/r/compare/v1.1.0...v1.2.0\n[1.1.0]: https",
	).Replace(sample)
	if got != want {
		t.Errorf("got\n%s\nwant\n%s", got, want)
	}
	// What it wrote parses again, and Unreleased is empty now.
	again := parse(t, got)
	if err := again.Release("v1.3.0", "2026-04-01"); err == nil || !strings.Contains(err.Error(), "nothing is under") {
		t.Errorf("Release with nothing under Unreleased: %v", err)
	}
}

func TestReleaseRefuses(t *testing.T) {
	for _, tc := range []struct{ version, date, err string }{
		{"v1.1.0", "2026-03-01", "not newer"},
		{"v1.0.5", "2026-03-01", "not newer"},
		{"v1.2", "2026-03-01", "not a version"},
		{"v1.2.0-rc.1", "2026-03-01", "not a version"},
		{"v1.2.0", "March", "not YYYY-MM-DD"},
	} {
		err := parse(t, sample).Release(tc.version, tc.date)
		if err == nil || !strings.Contains(err.Error(), tc.err) {
			t.Errorf("Release(%s, %s) = %v; want %q", tc.version, tc.date, err, tc.err)
		}
	}
}

func TestFirstRelease(t *testing.T) {
	c := parse(t, "# Changelog\n\n## [Unreleased]\n\n### Added\n\n- All of it.\n\n[Unreleased]: https://github.com/o/r/compare/v0.0.0...HEAD\n")
	if err := c.Release("v1.0.0", "2026-01-01"); err != nil {
		t.Fatal(err)
	}
	if got := c.Links["1.0.0"]; got != "https://github.com/o/r/releases/tag/v1.0.0" {
		t.Errorf("the first version links %q", got)
	}
}

func TestReleased(t *testing.T) {
	got := string(parse(t, sample).Released())
	if strings.Contains(got, "Unreleased") || strings.Contains(got, "A fix.") {
		t.Errorf("Released keeps Unreleased:\n%s", got)
	}
	if !strings.Contains(got, "## [1.1.0] - 2026-02-01") || !strings.HasSuffix(got, "[1.0.0]: https://github.com/o/r/releases/tag/v1.0.0\n") {
		t.Errorf("Released lost a version:\n%s", got)
	}
}

func TestParseRefuses(t *testing.T) {
	for _, tc := range []struct{ name, old, new, err string }{
		{"no title", "# Changelog", "# Changes", "# Changelog"},
		{"Unreleased not first", "## [Unreleased]", "## [1.2.0] - 2026-03-01", "first section"},
		{"no date", "## [1.0.0] - 2026-01-01", "## [1.0.0]", "no date"},
		{"bad heading", "## [1.0.0] - 2026-01-01", "## 1.0.0", "a section's heading"},
		{"not a version", "## [1.0.0] - 2026-01-01", "## [one] - 2026-01-01", "not a version"},
		{"order", "## [1.0.0] - 2026-01-01", "## [1.2.0] - 2026-01-01", "newest first"},
		{"unknown kind", "### Fixed", "### Bugs", "none of Added"},
		{"kind twice", "### Fixed\n\n- A fix.", "### Fixed\n\n- A fix.\n\n### Fixed\n\n- Another.", "twice"},
		{"deeper heading", "About 1.1.0.", "#### More", "`### ` headings only"},
		{"no link", "[1.0.0]: https://github.com/o/r/releases/tag/v1.0.0\n", "", "has no link"},
		{"stray link", "[1.0.0]: https", "[2.0.0]: https://x\n[1.0.0]: https", "no section has that name"},
		{"Unreleased link", "compare/v1.1.0...HEAD", "tree/main", "not https://<repository>/compare"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := Parse([]byte(strings.Replace(sample, tc.old, tc.new, 1)))
			if err == nil || !strings.Contains(err.Error(), tc.err) {
				t.Errorf("err = %v; want %q", err, tc.err)
			}
		})
	}
}
