package main

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/harbur/kubernetic-portal/backend/notices"
)

const mitText = `MIT License

Copyright (c) 2026 Someone

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`

func write(t *testing.T, dir string, files map[string]string) {
	t.Helper()
	for name, text := range files {
		p := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func TestLicenseFiles(t *testing.T) {
	dir := t.TempDir()
	write(t, dir, map[string]string{
		"LICENSE":            mitText,
		"NOTICE":             "Some notice, which names no license.",
		"license.go":         "package x // code named like a license: not one",
		"vendored/LICENSE":   mitText,
		"custom/LICENSE.txt": "You may use this if you send me a postcard.",
	})

	files, ids, err := licenseFiles(dir, ".", false)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, f := range files {
		names = append(names, f.Name)
	}
	if !slices.Equal(names, []string{"LICENSE", "NOTICE"}) || !slices.Equal(ids, []string{"MIT"}) {
		t.Fatalf("root: files %v, ids %v", names, ids)
	}

	// Nested, named by their path in the module.
	if files, ids, _ := licenseFiles(dir, "vendored", false); len(files) != 1 || files[0].Name != "vendored/LICENSE" || !slices.Equal(ids, []string{"MIT"}) {
		t.Fatalf("vendored: %v %v", files, ids)
	}

	// A license licensecheck can't name is no license allowed, unless reviewed.
	_, ids, _ = licenseFiles(dir, "custom", false)
	if len(ids) != 1 || allowed[ids[0]] || !strings.Contains(ids[0], "custom/LICENSE.txt only") {
		t.Fatalf("custom: %v", ids)
	}
	if _, ids, _ := licenseFiles(dir, "custom", true); len(ids) != 0 {
		t.Fatalf("custom, reviewed: %v", ids)
	}
}

func TestAllowed(t *testing.T) {
	for _, id := range []string{"MIT", "Apache-2.0", "BSD-3-Clause", "ISC", "OFL-1.1"} {
		if !allowed[id] {
			t.Errorf("%s not allowed", id)
		}
	}
	// Copyleft: what links or contains it would owe terms ee/'s license can't meet.
	for _, id := range []string{"GPL-2.0", "GPL-3.0", "LGPL-2.1", "AGPL-3.0", "MPL-2.0", "EPL-2.0", "SSPL-1.0"} {
		if allowed[id] {
			t.Errorf("%s allowed", id)
		}
	}
	if r := npmRefusals(notices.Package{Name: "x", Version: "1", Files: []notices.File{{Name: "LICENSE", Text: mitText}}}); len(r) != 0 {
		t.Errorf("MIT package refused: %v", r)
	}
	if r := npmRefusals(notices.Package{Name: "x", Version: "1", Files: []notices.File{{Name: "LICENSE", Text: "Send me a postcard."}}}); len(r) != 1 {
		t.Errorf("unknown license not refused: %v", r)
	}
}
