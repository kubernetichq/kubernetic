// Package changelog reads and writes CHANGELOG.md, the one source of
// Kubernetic's release notes, in the Keep a Changelog format
// (https://keepachangelog.com/en/1.1.0/):
//
//	# Changelog
//
//	Anything before the first section: what the file is.
//
//	## [Unreleased]
//
//	### Fixed
//
//	- A line a pull request added.
//
//	## [5.1.0] - 2026-12-15
//
//	An optional paragraph about the version.
//
//	### Added
//
//	- …
//
//	[Unreleased]: https://github.com/kubernetichq/kubernetic/compare/v5.1.0...HEAD
//	[5.1.0]: https://github.com/kubernetichq/kubernetic/releases/tag/v5.1.0
//
// Unreleased comes first, then each version, newest first, dated, under the
// headings Added, Changed, Deprecated, Removed, Fixed and Security; a link
// for every section ends the file. Releasing moves what is under Unreleased
// under the version (Release), a GitHub Release's body is that version's
// section (Notes), and what is attached to it is the file without
// Unreleased (Released).
package changelog

import (
	"bytes"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Unreleased names the section that collects what is not released yet.
const Unreleased = "Unreleased"

// Kinds are the headings a section's changes go under, in Keep a
// Changelog's order.
var Kinds = []string{"Added", "Changed", "Deprecated", "Removed", "Fixed", "Security"}

// Changelog is CHANGELOG.md, parsed.
type Changelog struct {
	// Preamble is the title and what comes before the first section.
	Preamble []string
	// Sections are Unreleased, then each version, newest first.
	Sections []Section
	// Links are the link reference definitions that end the file, by label
	// ("Unreleased", "5.1.0").
	Links map[string]string
}

// Section is one `## [...]` section.
type Section struct {
	// Name is Unreleased or a version, X.Y.Z, with no v.
	Name string
	// Date is the version's release date, YYYY-MM-DD; empty for Unreleased.
	Date string
	// Body is what is under the heading, with no blank lines around it.
	Body []string
}

var (
	headingRE = regexp.MustCompile(`^## \[([^\]]+)\](?: - (\d{4}-\d{2}-\d{2}))?$`)
	versionRE = regexp.MustCompile(`^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$`)
	linkRE    = regexp.MustCompile(`^\[([^\]]+)\]: (\S+)$`)
	compareRE = regexp.MustCompile(`^(https://\S+)/compare/\S+\.\.\.HEAD$`)
)

// Parse reads a changelog and checks that it is in the format above.
func Parse(data []byte) (*Changelog, error) {
	lines := strings.Split(strings.ReplaceAll(string(data), "\r\n", "\n"), "\n")
	c := &Changelog{Links: map[string]string{}}

	// The link definitions: the last lines that are one, blank lines aside.
	end := len(lines)
	for end > 0 {
		line := lines[end-1]
		if m := linkRE.FindStringSubmatch(line); m != nil {
			if _, dup := c.Links[m[1]]; dup {
				return nil, fmt.Errorf("[%s] is linked twice", m[1])
			}
			c.Links[m[1]] = m[2]
		} else if strings.TrimSpace(line) != "" {
			break
		}
		end--
	}

	var cur *Section
	for i, line := range lines[:end] {
		if strings.HasPrefix(line, "## ") {
			m := headingRE.FindStringSubmatch(line)
			if m == nil {
				return nil, fmt.Errorf("line %d: %q: a section's heading is `## [Unreleased]` or `## [X.Y.Z] - YYYY-MM-DD`", i+1, line)
			}
			c.Sections = append(c.Sections, Section{Name: m[1], Date: m[2]})
			cur = &c.Sections[len(c.Sections)-1]
			continue
		}
		if cur == nil {
			c.Preamble = append(c.Preamble, line)
		} else {
			cur.Body = append(cur.Body, line)
		}
	}
	c.Preamble = trim(c.Preamble)
	for i := range c.Sections {
		c.Sections[i].Body = trim(c.Sections[i].Body)
	}
	return c, c.check()
}

func (c *Changelog) check() error {
	if len(c.Preamble) == 0 || c.Preamble[0] != "# Changelog" {
		return errors.New("the first line is not `# Changelog`")
	}
	if len(c.Sections) == 0 || c.Sections[0].Name != Unreleased || c.Sections[0].Date != "" {
		return errors.New("the first section is not `## [Unreleased]`, undated")
	}
	var newer []int
	for _, s := range c.Sections {
		if s.Name != Unreleased {
			v, err := parseVersion(s.Name)
			if err != nil {
				return err
			}
			if s.Date == "" {
				return fmt.Errorf("[%s] has no date: `## [%s] - YYYY-MM-DD`", s.Name, s.Name)
			}
			if newer != nil && compare(v, newer) >= 0 {
				return fmt.Errorf("[%s] comes after a version no newer: newest first", s.Name)
			}
			newer = v
		} else if newer != nil || s.Date != "" {
			return errors.New("[Unreleased] is first and undated, and only once")
		}
		if err := checkBody(s); err != nil {
			return err
		}
		if _, ok := c.Links[s.Name]; !ok {
			return fmt.Errorf("[%s] has no link at the end: `[%s]: https://…`", s.Name, s.Name)
		}
	}
	for label := range c.Links {
		if c.section(label) == nil {
			return fmt.Errorf("[%s] is linked, but no section has that name", label)
		}
	}
	if _, err := c.repoURL(); err != nil {
		return err
	}
	return nil
}

// checkBody checks a section's headings: Kinds only, each once.
func checkBody(s Section) error {
	var seen []string
	for _, line := range s.Body {
		if strings.HasPrefix(line, "#") && !strings.HasPrefix(line, "### ") {
			return fmt.Errorf("[%s]: %q: a section holds `### ` headings only", s.Name, line)
		}
		kind, ok := strings.CutPrefix(line, "### ")
		if !ok {
			continue
		}
		if !slices.Contains(Kinds, kind) {
			return fmt.Errorf("[%s]: `### %s` is none of %s", s.Name, kind, strings.Join(Kinds, ", "))
		}
		if slices.Contains(seen, kind) {
			return fmt.Errorf("[%s]: `### %s` is there twice", s.Name, kind)
		}
		seen = append(seen, kind)
	}
	return nil
}

// repoURL is the repository the links point to, read off Unreleased's.
func (c *Changelog) repoURL() (string, error) {
	m := compareRE.FindStringSubmatch(c.Links[Unreleased])
	if m == nil {
		return "", fmt.Errorf("[Unreleased]'s link is %q, not https://<repository>/compare/<tag>...HEAD", c.Links[Unreleased])
	}
	return m[1], nil
}

func (c *Changelog) section(name string) *Section {
	for i := range c.Sections {
		if c.Sections[i].Name == name {
			return &c.Sections[i]
		}
	}
	return nil
}

// Has says whether a version (v5.1.0 or 5.1.0) has a section.
func (c *Changelog) Has(version string) bool {
	return c.section(strings.TrimPrefix(version, "v")) != nil
}

// Notes is what a version's section says, its heading left out: a GitHub
// Release's body. The version is v5.1.0, 5.1.0 or Unreleased. It is an
// error for the section to be missing or empty.
func (c *Changelog) Notes(version string) (string, error) {
	name := strings.TrimPrefix(version, "v")
	s := c.section(name)
	if s == nil {
		return "", fmt.Errorf("CHANGELOG.md has no section [%s]", name)
	}
	if len(s.Body) == 0 {
		return "", fmt.Errorf("CHANGELOG.md's [%s] says nothing", name)
	}
	return strings.Join(s.Body, "\n") + "\n", nil
}

// Release moves what is under Unreleased under version (vX.Y.Z), dated
// date, leaving Unreleased empty, and links the new section to the changes
// since the version before it. Unreleased must list a change, and version be
// newer than the latest.
func (c *Changelog) Release(version, date string) error {
	name := strings.TrimPrefix(version, "v")
	v, err := parseVersion(name)
	if err != nil {
		return err
	}
	if !regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`).MatchString(date) {
		return fmt.Errorf("the date is %q, not YYYY-MM-DD", date)
	}
	unreleased := &c.Sections[0]
	if !slices.ContainsFunc(unreleased.Body, func(l string) bool { return strings.HasPrefix(l, "- ") }) {
		return errors.New("nothing is under [Unreleased] in CHANGELOG.md: say what this version changes there first")
	}
	var latest string
	if len(c.Sections) > 1 {
		latest = c.Sections[1].Name
		lv, _ := parseVersion(latest)
		if compare(v, lv) <= 0 {
			return fmt.Errorf("%s is not newer than [%s], the latest in CHANGELOG.md", version, latest)
		}
	}
	repo, err := c.repoURL()
	if err != nil {
		return err
	}

	released := Section{Name: name, Date: date, Body: unreleased.Body}
	unreleased.Body = nil
	c.Sections = slices.Insert(c.Sections, 1, released)
	c.Links[Unreleased] = fmt.Sprintf("%s/compare/v%s...HEAD", repo, name)
	if latest == "" {
		c.Links[name] = fmt.Sprintf("%s/releases/tag/v%s", repo, name)
	} else {
		c.Links[name] = fmt.Sprintf("%s/compare/v%s...v%s", repo, latest, name)
	}
	return nil
}

// Bytes is the changelog as CHANGELOG.md holds it.
func (c *Changelog) Bytes() []byte {
	return c.render(c.Sections)
}

// Released is the changelog without Unreleased: what a GitHub Release
// attaches, for what reads the latest one's (the website's changelog).
func (c *Changelog) Released() []byte {
	return c.render(c.Sections[1:])
}

func (c *Changelog) render(sections []Section) []byte {
	var b bytes.Buffer
	fmt.Fprintf(&b, "%s\n", strings.Join(c.Preamble, "\n"))
	for _, s := range sections {
		fmt.Fprintf(&b, "\n## [%s]", s.Name)
		if s.Date != "" {
			fmt.Fprintf(&b, " - %s", s.Date)
		}
		b.WriteString("\n")
		if len(s.Body) > 0 {
			fmt.Fprintf(&b, "\n%s\n", strings.Join(s.Body, "\n"))
		}
	}
	b.WriteString("\n")
	for _, s := range sections {
		fmt.Fprintf(&b, "[%s]: %s\n", s.Name, c.Links[s.Name])
	}
	return b.Bytes()
}

func trim(lines []string) []string {
	blank := func(l string) bool { return strings.TrimSpace(l) == "" }
	for len(lines) > 0 && blank(lines[0]) {
		lines = lines[1:]
	}
	for len(lines) > 0 && blank(lines[len(lines)-1]) {
		lines = lines[:len(lines)-1]
	}
	return lines
}

func parseVersion(s string) ([]int, error) {
	m := versionRE.FindStringSubmatch(s)
	if m == nil {
		return nil, fmt.Errorf("[%s] is not a version, X.Y.Z", s)
	}
	v := make([]int, 3)
	for i := range v {
		v[i], _ = strconv.Atoi(m[i+1])
	}
	return v, nil
}

func compare(a, b []int) int {
	return slices.Compare(a, b)
}
