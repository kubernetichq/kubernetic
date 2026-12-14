// Command gen makes the license notices the binary carries
// (notices/dist/notices.json.gz) and THIRD_PARTY_NOTICES, the same as text
// to ship beside it. `make notices` runs it from backend/, after `make ui`:
//
//	go run ./notices/gen -ui web/dist/third-party-notices.json -root .. \
//	    -out notices/dist -text ../bin/THIRD_PARTY_NOTICES
//
// The Go modules are those of every build of ./cmd/kubernetic, the CLI's and
// the desktop app's on each OS (`go list -deps`), so one list serves all
// binaries; the npm packages are what the UI's bundle holds, as its build
// listed them (ui/vite.notices.ts). It fails on a module with no license
// file, whose terms are unknown, or one under a license not allowed (see
// allowed): neither ships until it is reviewed.
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/google/licensecheck"

	"github.com/harbur/kubernetic-portal/backend/notices"
)

// builds are the binaries ./cmd/kubernetic is built as (the Makefile's dist,
// desktop, desktop-windows and desktop-linux): each links its own modules.
var builds = []struct{ goos, cgo, tags string }{
	{"linux", "0", ""},
	{"darwin", "0", ""},
	{"windows", "0", ""},
	{"darwin", "1", "desktop"},
	{"windows", "0", "desktop,production"},
	{"linux", "1", "desktop,production"},
}

// noticeFile is a license or notice file (ui/vite.notices.ts's NOTICE_FILE),
// sourceFile code named like one (kube-openapi's license.go).
var (
	noticeFile = regexp.MustCompile(`(?i)^(licen[cs]e|copying|notice|patents|unlicense)([-._].*)?$`)
	sourceFile = regexp.MustCompile(`(?i)\.(go|[cm]?[jt]sx?|json|ya?ml|py|rb|[ch]|s|html?|css)$`)
)

// minCoverage is how much of a license file must be licenses licensecheck
// knows: less, and the rest (a clause added to MIT) could say anything.
const minCoverage = 75

// reviewed are packages whose license files someone read whole, which are
// less than minCoverage a known license for a harmless reason: why. What
// licenses they hold must still be allowed.
var reviewed = map[string]string{
	"lucide-react": "ISC, and MIT for the icons derived from Feather: the rest is the list of those icons",
}

func main() {
	log.SetFlags(0)
	log.SetPrefix("notices: ")
	ui := flag.String("ui", "", "the UI's bundled packages, as its build wrote them (third-party-notices.json)")
	root := flag.String("root", "..", "the repository's root, where LICENSE, NOTICE and ee/LICENSE are")
	out := flag.String("out", "notices/dist", "the folder to write "+notices.FileName+" in")
	text := flag.String("text", "", "where to write THIRD_PARTY_NOTICES as text (optional)")
	pkg := flag.String("pkg", "./cmd/kubernetic", "the package whose builds are listed")
	flag.Parse()
	if *ui == "" {
		log.Fatal("-ui is required: run make ui first")
	}

	n, err := collect(*root, *ui, *pkg)
	if err != nil {
		log.Fatal(err)
	}
	var buf bytes.Buffer
	if err := notices.Encode(&buf, n); err != nil {
		log.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(*out, notices.FileName), buf.Bytes(), 0o644); err != nil {
		log.Fatal(err)
	}
	if *text != "" {
		if err := os.MkdirAll(filepath.Dir(*text), 0o755); err != nil {
			log.Fatal(err)
		}
		if err := os.WriteFile(*text, []byte(n.ThirdParty()), 0o644); err != nil {
			log.Fatal(err)
		}
	}
	goCount := 0
	for _, p := range n.Packages {
		if p.Ecosystem == "go" {
			goCount++
		}
	}
	fmt.Printf("notices: %d Go modules, %d npm packages\n", goCount, len(n.Packages)-goCount)
}

func collect(root, uiFile, pkg string) (notices.Notices, error) {
	var n notices.Notices
	for _, f := range []struct {
		dst  *string
		path string
	}{{&n.Notice, "NOTICE"}, {&n.License, "LICENSE"}, {&n.EELicense, "ee/LICENSE"}} {
		b, err := os.ReadFile(filepath.Join(root, f.path))
		if err != nil {
			return n, err
		}
		*f.dst = string(b)
	}

	std, err := goStd()
	if err != nil {
		return n, err
	}
	mods, err := goModules(pkg)
	if err != nil {
		return n, err
	}
	var npm []notices.Package
	b, err := os.ReadFile(uiFile)
	if err != nil {
		return n, err
	}
	if err := json.Unmarshal(b, &npm); err != nil {
		return n, fmt.Errorf("%s: %w", uiFile, err)
	}
	if len(npm) == 0 {
		return n, fmt.Errorf("%s lists no packages", uiFile)
	}
	var refused []string
	for _, p := range npm {
		refused = append(refused, npmRefusals(p)...)
	}
	if len(refused) > 0 {
		return n, fmt.Errorf("not under a license Kubernetic may ship (allowed in notices/gen): %s", strings.Join(refused, ", "))
	}
	n.Packages = append(append([]notices.Package{std}, mods...), npm...)
	return n, nil
}

// goStd is Go's standard library and runtime, which every Go binary links.
func goStd() (notices.Package, error) {
	out, err := exec.Command("go", "env", "GOROOT", "GOVERSION").Output()
	if err != nil {
		return notices.Package{}, fmt.Errorf("go env: %w", err)
	}
	lines := strings.Fields(string(out))
	if len(lines) != 2 {
		return notices.Package{}, fmt.Errorf("go env: %q", out)
	}
	p := notices.Package{Name: "Go standard library", Version: lines[1], Ecosystem: "go"}
	files, ids, err := licenseFiles(lines[0], ".", false)
	if err == nil && len(files) == 0 {
		err = fmt.Errorf("no LICENSE in GOROOT %s", lines[0])
	}
	p.Files, p.License = files, strings.Join(ids, " AND ")
	return p, err
}

type listed struct {
	Dir      string
	Standard bool
	Module   *module
}

type module struct {
	Path, Version, Dir string
	Main               bool
	Replace            *module
}

// allowed are the licenses a dependency may be under: permissive ones, which
// ask only that their notices travel with the code (this package's job), so
// they sit with Apache-2.0 and with ee/'s proprietary license alike, and
// OFL-1.1, which lets a font be bundled with any software, though not sold
// by itself. Copyleft ones (GPL, LGPL, AGPL, MPL, EPL, CDDL, SSPL) put terms
// on what links or contains them that ee/'s license can't meet: one fails the
// build until it is reviewed and, if it is fine, added here. Keep in step with
// ALLOWED in ui/vite.notices.ts.
var allowed = map[string]bool{
	"0BSD": true, "Apache-2.0": true, "BSD-2-Clause": true, "BSD-3-Clause": true, "BSL-1.0": true,
	"CC0-1.0": true, "ISC": true, "MIT": true, "MIT-0": true, "OFL-1.1": true, "Unlicense": true, "Zlib": true,
}

// goModules lists the modules every build of pkg links, with their license
// files: at the module's root, and in any folder between it and a package
// the binary links, where code kept in the module (vendored, ported) may be
// under a license of its own.
func goModules(pkg string) ([]notices.Package, error) {
	byPath := map[string]module{}
	dirs := map[string]map[string]bool{} // by module path: the folders to read
	for _, b := range builds {
		cmd := exec.Command("go", "list", "-deps", "-json=Dir,Standard,Module", "-tags", b.tags, pkg)
		cmd.Env = append(os.Environ(), "GOOS="+b.goos, "CGO_ENABLED="+b.cgo, "GOFLAGS=-mod=readonly")
		cmd.Stderr = os.Stderr
		out, err := cmd.Output()
		if err != nil {
			return nil, fmt.Errorf("go list (GOOS=%s tags=%q): %w", b.goos, b.tags, err)
		}
		dec := json.NewDecoder(bytes.NewReader(out))
		for {
			var p listed
			if err := dec.Decode(&p); errors.Is(err, io.EOF) {
				break
			} else if err != nil {
				return nil, err
			}
			if p.Standard || p.Module == nil || p.Module.Main {
				continue
			}
			m := *p.Module
			if m.Replace != nil {
				m.Version, m.Dir = m.Replace.Version, m.Replace.Dir
			}
			if m.Dir == "" {
				return nil, fmt.Errorf("%s %s is not downloaded: run go mod download", m.Path, m.Version)
			}
			byPath[m.Path] = m
			if dirs[m.Path] == nil {
				dirs[m.Path] = map[string]bool{}
			}
			for d := p.Dir; ; d = filepath.Dir(d) {
				rel, err := filepath.Rel(m.Dir, d)
				if err != nil || strings.HasPrefix(rel, "..") {
					break
				}
				dirs[m.Path][rel] = true
				if rel == "." {
					break
				}
			}
		}
	}

	var pkgs []notices.Package
	var missing, refused []string
	for path, m := range byPath {
		var files []notices.File
		var ids []string
		for _, rel := range slices.Sorted(maps.Keys(dirs[path])) {
			_, ok := reviewed[m.Path]
			f, i, err := licenseFiles(m.Dir, rel, ok)
			if err != nil {
				return nil, err
			}
			files = append(files, f...)
			for _, id := range i {
				if !slices.Contains(ids, id) {
					ids = append(ids, id)
				}
			}
		}
		name := m.Path + "@" + m.Version
		switch {
		case len(files) == 0:
			missing = append(missing, name)
			continue
		case len(ids) == 0:
			refused = append(refused, name+" (a license licensecheck doesn't recognise)")
		default:
			for _, id := range ids {
				if !allowed[id] {
					refused = append(refused, name+" ("+id+")")
				}
			}
		}
		pkgs = append(pkgs, notices.Package{Name: m.Path, Version: m.Version, Ecosystem: "go", License: strings.Join(ids, " AND "), Files: files})
	}
	if len(missing) > 0 {
		slices.Sort(missing)
		return nil, fmt.Errorf("no license file in %s: find its terms before it ships", strings.Join(missing, ", "))
	}
	if len(refused) > 0 {
		slices.Sort(refused)
		return nil, fmt.Errorf("not under a license Kubernetic may ship (allowed in notices/gen): %s", strings.Join(refused, ", "))
	}
	slices.SortFunc(pkgs, func(a, b notices.Package) int { return strings.Compare(a.Name, b.Name) })
	return pkgs, nil
}

// licenseFiles reads the license and notice files in the folder rel of dir,
// named by their path there, and the licenses the license files hold (not
// NOTICE or PATENTS, which only add to them).
func licenseFiles(dir, rel string, wasReviewed bool) ([]notices.File, []string, error) {
	entries, err := os.ReadDir(filepath.Join(dir, rel))
	if err != nil {
		return nil, nil, err
	}
	var files []notices.File
	var ids []string
	for _, e := range entries {
		if !e.Type().IsRegular() || !noticeFile.MatchString(e.Name()) || sourceFile.MatchString(e.Name()) {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, rel, e.Name()))
		if err != nil {
			return nil, nil, err
		}
		name := filepath.ToSlash(filepath.Join(rel, e.Name()))
		files = append(files, notices.File{Name: name, Text: string(b)})
		if l := strings.ToLower(e.Name()); strings.HasPrefix(l, "notice") || strings.HasPrefix(l, "patents") {
			continue
		}
		cov := licensecheck.Scan(b)
		if cov.Percent < minCoverage && !wasReviewed {
			// Not a license named: the caller refuses the module.
			return files, []string{fmt.Sprintf("%s only %.0f%% a known license", name, cov.Percent)}, nil
		}
		for _, m := range cov.Match {
			if !slices.Contains(ids, m.ID) {
				ids = append(ids, m.ID)
			}
		}
	}
	return files, ids, nil
}

// npmRefusals checks what an npm package's files hold, as the Go modules' are
// checked: its package.json names its license (ui/vite.notices.ts checks
// that), and its license files must say the same kind of thing.
func npmRefusals(p notices.Package) []string {
	var refused []string
	for _, f := range p.Files {
		if l := strings.ToLower(f.Name); strings.HasPrefix(l, "notice") || strings.HasPrefix(l, "patents") {
			continue
		}
		cov := licensecheck.Scan([]byte(f.Text))
		if _, ok := reviewed[p.Name]; cov.Percent < minCoverage && !ok {
			refused = append(refused, fmt.Sprintf("%s@%s (%s only %.0f%% a known license)", p.Name, p.Version, f.Name, cov.Percent))
			continue
		}
		for _, m := range cov.Match {
			if !allowed[m.ID] {
				refused = append(refused, fmt.Sprintf("%s@%s (%s: %s)", p.Name, p.Version, f.Name, m.ID))
			}
		}
	}
	return refused
}
