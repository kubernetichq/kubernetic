// Command changelog reads and writes CHANGELOG.md (package changelog). Run it
// from backend/:
//
//	go run ./changelog/cmd check              # is it well-formed?
//	go run ./changelog/cmd has v5.1.0         # does v5.1.0 have a section? (exit status)
//	go run ./changelog/cmd notes v5.1.0       # a version's notes: its Release's body
//	go run ./changelog/cmd release v5.2.0     # move Unreleased under v5.2.0, dated today (UTC)
//	go run ./changelog/cmd released           # the file without Unreleased: its Release's asset
//
// A prerelease's notes (v5.2.0-rc.1, which has no section of its own) are
// what is under Unreleased. -file names another file than ../CHANGELOG.md.
package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/kubernetichq/kubernetic/backend/changelog"
)

func main() {
	file := flag.String("file", "../CHANGELOG.md", "the changelog")
	date := flag.String("date", time.Now().UTC().Format(time.DateOnly), "release's date, YYYY-MM-DD")
	flag.Usage = func() {
		fmt.Fprintln(os.Stderr, "usage: changelog [-file CHANGELOG.md] [-date YYYY-MM-DD] check | has VERSION | notes VERSION | release VERSION | released")
		flag.PrintDefaults()
	}
	flag.Parse()
	if err := run(*file, *date, flag.Args()); err != nil {
		fmt.Fprintln(os.Stderr, "changelog:", err)
		os.Exit(1)
	}
}

func run(file, date string, args []string) error {
	if len(args) == 0 {
		flag.Usage()
		return errors.New("no command")
	}
	data, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	c, err := changelog.Parse(data)
	if err != nil {
		return fmt.Errorf("%s: %w", file, err)
	}
	cmd, args := args[0], args[1:]
	want := map[string]int{"check": 0, "has": 1, "notes": 1, "release": 1, "released": 0}
	n, ok := want[cmd]
	if !ok {
		return fmt.Errorf("no command %q", cmd)
	}
	if len(args) != n {
		return fmt.Errorf("%s takes %d argument(s)", cmd, n)
	}

	switch cmd {
	case "has":
		if !c.Has(args[0]) {
			return fmt.Errorf("CHANGELOG.md has no section for %s", args[0])
		}
	case "notes":
		version := args[0]
		if !c.Has(version) && strings.Contains(version, "-") {
			version = changelog.Unreleased
		}
		notes, err := c.Notes(version)
		if err != nil {
			return err
		}
		_, err = os.Stdout.WriteString(notes)
		return err
	case "release":
		if err := c.Release(args[0], date); err != nil {
			return err
		}
		return os.WriteFile(file, c.Bytes(), 0o644)
	case "released":
		_, err := os.Stdout.Write(c.Released())
		return err
	}
	return nil
}
