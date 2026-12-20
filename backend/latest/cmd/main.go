// Command latest makes and checks latest.json (package latest). Run it from
// backend/:
//
//	# latest.json for v5.2.0's desktop apps, its notes from CHANGELOG.md
//	go run ./latest/cmd make -version v5.2.0 -o ../bin/dist/latest.json ../bin/dist/Kubernetic-5.2.0.dmg …
//
//	# is each app it names the one v5.2.0's Release has? (exit status)
//	gh release view v5.2.0 --json assets | go run ./latest/cmd check ../bin/dist/latest.json
//
// A prerelease's notes (v5.2.0-rc.1, which has no section of its own) are
// what is under Unreleased.
package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"strings"

	"github.com/kubernetichq/kubernetic/backend/changelog"
	"github.com/kubernetichq/kubernetic/backend/latest"
)

const usage = `usage:
  latest make -version vX.Y.Z -o latest.json [-changelog FILE] [-info-plist FILE] APP...
  gh release view vX.Y.Z --json assets | latest check latest.json`

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "latest:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) == 0 {
		fmt.Fprintln(os.Stderr, usage)
		return errors.New("no command")
	}
	switch args[0] {
	case "make":
		return makeLatest(args[1:])
	case "check":
		return check(args[1:])
	default:
		fmt.Fprintln(os.Stderr, usage)
		return fmt.Errorf("no command %q", args[0])
	}
}

func makeLatest(args []string) error {
	fs := flag.NewFlagSet("make", flag.ContinueOnError)
	version := fs.String("version", "", "the release, vX.Y.Z")
	out := fs.String("o", "", "where to write latest.json")
	file := fs.String("changelog", "../CHANGELOG.md", "the changelog")
	plist := fs.String("info-plist", "../desktop/darwin/Info.plist", "the macOS app's Info.plist")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *version == "" || *out == "" || fs.NArg() == 0 {
		return errors.New("make takes -version, -o and the apps")
	}

	data, err := os.ReadFile(*file)
	if err != nil {
		return err
	}
	c, err := changelog.Parse(data)
	if err != nil {
		return fmt.Errorf("%s: %w", *file, err)
	}
	var notes string
	if c.Has(*version) || !strings.Contains(*version, "-") {
		if notes, err = c.Notes(*version); err != nil {
			return err
		}
	} else {
		// A prerelease: what is under Unreleased, which may be nothing yet.
		notes, _ = c.Notes(changelog.Unreleased)
	}
	info, err := os.ReadFile(*plist)
	if err != nil {
		return err
	}

	l, err := latest.Make(*version, notes, info, fs.Args())
	if err != nil {
		return err
	}
	b, err := l.JSON()
	if err != nil {
		return err
	}
	return os.WriteFile(*out, b, 0o644)
}

func check(args []string) error {
	if len(args) != 1 {
		return errors.New("check takes latest.json, and the Release's assets on stdin")
	}
	data, err := os.ReadFile(args[0])
	if err != nil {
		return err
	}
	l, err := latest.Parse(data)
	if err != nil {
		return err
	}
	var release struct {
		Assets []latest.Asset `json:"assets"`
	}
	if err := json.NewDecoder(os.Stdin).Decode(&release); err != nil {
		return fmt.Errorf("the Release's assets on stdin (gh release view --json assets): %w", err)
	}
	return l.Check(release.Assets)
}
