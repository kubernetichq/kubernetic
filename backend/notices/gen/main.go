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
// file: its terms are unknown, and it must not ship until they are.
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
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

// noticeFile is a license or notice file at a module's root (ui/vite.notices.ts's NOTICE_FILE).
var noticeFile = regexp.MustCompile(`(?i)^(licen[cs]e|copying|notice|patents|unlicense)([-._].*)?$`)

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
	p.Files, p.License, err = licenseFiles(lines[0])
	if err == nil && len(p.Files) == 0 {
		err = fmt.Errorf("no LICENSE in GOROOT %s", lines[0])
	}
	return p, err
}

type listed struct {
	Standard bool
	Module   *module
}

type module struct {
	Path, Version, Dir string
	Main               bool
	Replace            *module
}

// goModules lists the modules every build of pkg links, with their license files.
func goModules(pkg string) ([]notices.Package, error) {
	byPath := map[string]module{}
	for _, b := range builds {
		cmd := exec.Command("go", "list", "-deps", "-json=Standard,Module", "-tags", b.tags, pkg)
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
			byPath[m.Path] = m
		}
	}

	var pkgs []notices.Package
	var missing []string
	for _, m := range byPath {
		if m.Dir == "" {
			return nil, fmt.Errorf("%s %s is not downloaded: run go mod download", m.Path, m.Version)
		}
		files, license, err := licenseFiles(m.Dir)
		if err != nil {
			return nil, err
		}
		if len(files) == 0 {
			missing = append(missing, m.Path+"@"+m.Version)
			continue
		}
		pkgs = append(pkgs, notices.Package{Name: m.Path, Version: m.Version, Ecosystem: "go", License: license, Files: files})
	}
	if len(missing) > 0 {
		slices.Sort(missing)
		return nil, fmt.Errorf("no license file in %s: find its terms before it ships", strings.Join(missing, ", "))
	}
	slices.SortFunc(pkgs, func(a, b notices.Package) int { return strings.Compare(a.Name, b.Name) })
	return pkgs, nil
}

// licenseFiles reads the license and notice files at dir, and names the
// licenses the license files hold (not NOTICE or PATENTS, which only add to
// them).
func licenseFiles(dir string) ([]notices.File, string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, "", err
	}
	var files []notices.File
	var ids []string
	for _, e := range entries {
		if !e.Type().IsRegular() || !noticeFile.MatchString(e.Name()) {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			return nil, "", err
		}
		files = append(files, notices.File{Name: e.Name(), Text: string(b)})
		if l := strings.ToLower(e.Name()); strings.HasPrefix(l, "notice") || strings.HasPrefix(l, "patents") {
			continue
		}
		for _, m := range licensecheck.Scan(b).Match {
			if !slices.Contains(ids, m.ID) {
				ids = append(ids, m.ID)
			}
		}
	}
	return files, strings.Join(ids, " AND "), nil
}
