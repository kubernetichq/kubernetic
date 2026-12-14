// Package notices carries the licenses of what the binary is made of: its
// own (LICENSE, ee/LICENSE and NOTICE) and every third-party package's
// copyright and license files, the Go modules it links and the npm packages
// the UI it embeds bundles. MIT, BSD and Apache ask for those in every copy
// distributed, so they travel inside it: `kubernetic licenses` prints them,
// and the UI's "About Kubernetic" lists them (`GET /api/licenses`).
//
// dist/notices.json.gz is made by `make notices` (./gen) before the Go
// build, as web/dist is by `make ui`; a binary built without it has none,
// which Load reports.
package notices

import (
	"bytes"
	"compress/gzip"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"strings"
	"sync"
)

//go:embed all:dist
var dist embed.FS

// FileName is the generated file in dist/.
const FileName = "notices.json.gz"

// File is a license or notice file of a package, as written.
type File struct {
	Name string `json:"name"`
	Text string `json:"text"`
}

// Package is a third-party package in the binary.
type Package struct {
	// Name is the Go module's path or the npm package's name.
	Name    string `json:"name"`
	Version string `json:"version"`
	// Ecosystem is go or npm.
	Ecosystem string `json:"ecosystem"`
	// License names it in SPDX's terms (MIT, Apache-2.0, BSD-3-Clause), as
	// its files read or its package.json says; empty when neither tells.
	License string `json:"license"`
	Files   []File `json:"files"`
}

// Notices is everything the binary carries.
type Notices struct {
	// Notice is the NOTICE file: Kubernetic's own, which Apache-2.0 asks to keep.
	Notice string `json:"notice"`
	// License is LICENSE (Apache-2.0), EELicense ee/LICENSE.
	License   string    `json:"license"`
	EELicense string    `json:"eeLicense"`
	Packages  []Package `json:"packages"`
}

// ErrMissing is Load's error for a binary built without its notices.
var ErrMissing = errors.New("this binary was built without its license notices: build it with make (make notices)")

var (
	once   sync.Once
	loaded Notices
	err    error
)

// Load reads what the binary carries, once.
func Load() (Notices, error) {
	once.Do(func() { loaded, err = read(dist) })
	return loaded, err
}

func read(fsys fs.FS) (Notices, error) {
	f, err := fsys.Open("dist/" + FileName)
	if errors.Is(err, fs.ErrNotExist) {
		return Notices{}, ErrMissing
	}
	if err != nil {
		return Notices{}, err
	}
	defer f.Close()
	return Decode(f)
}

// Decode reads notices as Encode writes them.
func Decode(r io.Reader) (Notices, error) {
	zr, err := gzip.NewReader(r)
	if err != nil {
		return Notices{}, fmt.Errorf("license notices: %w", err)
	}
	var n Notices
	if err := json.NewDecoder(zr).Decode(&n); err != nil {
		return Notices{}, fmt.Errorf("license notices: %w", err)
	}
	return n, nil
}

// Encode writes notices gzipped: license texts compress well, and the binary
// carries them whole.
func Encode(w io.Writer, n Notices) error {
	zw, err := gzip.NewWriterLevel(w, gzip.BestCompression)
	if err != nil {
		return err
	}
	if err := json.NewEncoder(zw).Encode(n); err != nil {
		return err
	}
	return zw.Close()
}

const rule = "================================================================================"

// ThirdParty is the third-party notices as text: THIRD_PARTY_NOTICES.
func (n Notices) ThirdParty() string {
	var b bytes.Buffer
	b.WriteString("Kubernetic includes the following third-party software, each under its own\nlicense. Their copyright notices and license texts follow, as each ships them.\n\n")
	for _, p := range n.Packages {
		fmt.Fprintf(&b, "  %s %s (%s)\n", p.Name, p.Version, orUnknown(p.License))
	}
	for _, p := range n.Packages {
		fmt.Fprintf(&b, "\n%s\n%s %s (%s, %s)\n%s\n", rule, p.Name, p.Version, orUnknown(p.License), p.Ecosystem, rule)
		for _, f := range p.Files {
			fmt.Fprintf(&b, "\n--- %s\n\n%s\n", f.Name, strings.TrimRight(f.Text, "\n\r\t "))
		}
	}
	return b.String()
}

// Text is everything as text, as `kubernetic licenses` prints it: NOTICE,
// LICENSE, ee/LICENSE, then the third-party notices.
func (n Notices) Text() string {
	var b strings.Builder
	section := func(title, text string) {
		fmt.Fprintf(&b, "%s\n%s\n%s\n\n%s\n\n", rule, title, rule, strings.TrimRight(text, "\n\r\t "))
	}
	section("NOTICE", n.Notice)
	section("LICENSE (Apache-2.0)", n.License)
	section("ee/LICENSE (Kubernetic Enterprise Edition)", n.EELicense)
	section("THIRD_PARTY_NOTICES", n.ThirdParty())
	return b.String()
}

func orUnknown(license string) string {
	if license == "" {
		return "see its license files"
	}
	return license
}
