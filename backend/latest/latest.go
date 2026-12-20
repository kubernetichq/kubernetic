// Package latest makes latest.json, the file every v5 install reads to learn
// of a newer version. `make desktop-dist` writes it beside the desktop apps,
// and `make desktop-publish` attaches it to the version's GitHub Release
// last, once it has checked that each app it names is the one the Release
// has. www.kubernetic.com/desktop/latest.json serves the latest Release's
// (a prerelease is never "latest"):
//
//	{
//	  "version": "5.2.0",
//	  "notes": "### Fixed\n\n- …\n",
//	  "platforms": {
//	    "darwin-arm64": {
//	      "url": "https://github.com/kubernetichq/kubernetic/releases/download/v5.2.0/Kubernetic-5.2.0.dmg",
//	      "sha256": "60d4…",
//	      "minimumOs": { "name": "macOS", "version": "11.0" }
//	    },
//	    …
//	  }
//	}
//
// A platform is GOOS-GOARCH, as the running app has them (runtime.GOOS,
// runtime.GOARCH). Notes are the version's CHANGELOG.md section, Markdown.
// minimumOs is what the download needs to run: a macOS version, a Windows
// version, or on Linux the glibc version its binary links against.
package latest

import (
	"crypto/sha256"
	"debug/elf"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Repo is where the Releases are.
const Repo = "https://github.com/kubernetichq/kubernetic"

// Latest is latest.json.
type Latest struct {
	// Version is X.Y.Z, with no v.
	Version string `json:"version"`
	// Notes are the version's section of CHANGELOG.md, Markdown.
	Notes string `json:"notes"`
	// Platforms are the downloads, by GOOS-GOARCH.
	Platforms map[string]Download `json:"platforms"`
}

// Download is one platform's app, attached to the version's Release.
type Download struct {
	URL       string    `json:"url"`
	SHA256    string    `json:"sha256"`
	MinimumOS MinimumOS `json:"minimumOs"`
}

// MinimumOS is what a download needs to run: the earliest Name at Version.
type MinimumOS struct {
	// Name is macOS, Windows or glibc.
	Name    string `json:"name"`
	Version string `json:"version"`
}

// Windows10 is the desktop app's floor on Windows: Go's (since Go 1.21) and
// WebView2's.
var Windows10 = MinimumOS{Name: "Windows", Version: "10.0"}

var (
	versionRE = regexp.MustCompile(`^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$`)
	plistRE   = regexp.MustCompile(`<key>LSMinimumSystemVersion</key>\s*<string>([^<]+)</string>`)
)

// Make is latest.json for version (vX.Y.Z), its notes, and the desktop apps
// built for it, named as `make desktop-dist` names them:
//
//	Kubernetic-X.Y.Z.dmg                   macOS, universal: darwin-arm64 and darwin-amd64
//	Kubernetic-X.Y.Z-windows-<arch>.exe    windows-<arch>
//	Kubernetic-X.Y.Z-linux-<arch>          linux-<arch>
//
// infoPlist is the macOS app's Info.plist, which says the macOS it needs.
func Make(version, notes string, infoPlist []byte, files []string) (*Latest, error) {
	m := versionRE.FindStringSubmatch(version)
	if m == nil {
		return nil, fmt.Errorf("the version is %q, not vX.Y.Z", version)
	}
	rel := m[1]
	tag := "v" + rel
	l := &Latest{Version: rel, Notes: notes, Platforms: map[string]Download{}}
	q := regexp.QuoteMeta(rel)
	dmg := regexp.MustCompile(`^Kubernetic-` + q + `\.dmg$`)
	windows := regexp.MustCompile(`^Kubernetic-` + q + `-windows-([a-z0-9]+)\.exe$`)
	linux := regexp.MustCompile(`^Kubernetic-` + q + `-linux-([a-z0-9]+)$`)

	for _, file := range files {
		name := filepath.Base(file)
		var platforms []string
		var min MinimumOS
		switch {
		case dmg.MatchString(name):
			p := plistRE.FindSubmatch(infoPlist)
			if p == nil {
				return nil, errors.New("Info.plist has no LSMinimumSystemVersion")
			}
			platforms, min = []string{"darwin-arm64", "darwin-amd64"}, MinimumOS{Name: "macOS", Version: string(p[1])}
		case windows.MatchString(name):
			platforms, min = []string{"windows-" + windows.FindStringSubmatch(name)[1]}, Windows10
		case linux.MatchString(name):
			glibc, err := GlibcVersion(file)
			if err != nil {
				return nil, err
			}
			platforms, min = []string{"linux-" + linux.FindStringSubmatch(name)[1]}, MinimumOS{Name: "glibc", Version: glibc}
		default:
			return nil, fmt.Errorf("%s: not a desktop app of %s", name, tag)
		}
		sum, err := hashFile(file)
		if err != nil {
			return nil, err
		}
		for _, p := range platforms {
			if _, ok := l.Platforms[p]; ok {
				return nil, fmt.Errorf("%s: a second app for %s", name, p)
			}
			l.Platforms[p] = Download{URL: Repo + "/releases/download/" + tag + "/" + name, SHA256: sum, MinimumOS: min}
		}
	}
	if len(l.Platforms) == 0 {
		return nil, errors.New("no desktop app")
	}
	return l, nil
}

// JSON is latest.json's bytes.
func (l *Latest) JSON() ([]byte, error) {
	b, err := json.MarshalIndent(l, "", "  ")
	if err != nil {
		return nil, err
	}
	return append(b, '\n'), nil
}

// Asset is one file of a GitHub Release, as `gh release view --json assets`
// lists it.
type Asset struct {
	Name string `json:"name"`
	// Digest is sha256:<hex>, which GitHub works out from what was uploaded.
	Digest string `json:"digest"`
}

// Check says whether each app l names is on the Release, as it was built: a
// rerun after a failure builds the apps again, signed anew, but keeps those
// the Release already has, which l would not match.
func (l *Latest) Check(assets []Asset) error {
	digests := map[string]string{}
	for _, a := range assets {
		digests[a.Name] = strings.TrimPrefix(a.Digest, "sha256:")
	}
	var problems []string
	for _, p := range slices.Sorted(maps.Keys(l.Platforms)) {
		d := l.Platforms[p]
		name := d.URL[strings.LastIndex(d.URL, "/")+1:]
		switch have, ok := digests[name]; {
		case !ok:
			problems = append(problems, fmt.Sprintf("the Release has no %s", name))
		case have != d.SHA256:
			problems = append(problems, fmt.Sprintf("the Release's %s isn't the one built here", name))
		}
	}
	problems = slices.Compact(problems)
	if len(problems) > 0 {
		return errors.New(strings.Join(problems, "; "))
	}
	return nil
}

// GlibcVersion is the newest glibc symbol version a Linux binary links
// against (GLIBC_2.34 → "2.34"): the earliest glibc it runs on.
func GlibcVersion(path string) (string, error) {
	f, err := elf.Open(path)
	if err != nil {
		return "", fmt.Errorf("%s: %w", path, err)
	}
	defer f.Close()
	symbols, err := f.ImportedSymbols()
	if err != nil {
		return "", fmt.Errorf("%s: %w", path, err)
	}
	versions := make([]string, 0, len(symbols))
	for _, s := range symbols {
		versions = append(versions, s.Version)
	}
	v := NewestGlibc(versions)
	if v == "" {
		return "", fmt.Errorf("%s: links against no glibc", path)
	}
	return v, nil
}

// NewestGlibc is the newest of the GLIBC_X.Y symbol versions, as X.Y; "" for
// none. Others (GLIBC_PRIVATE, GCC_3.0) are left out.
func NewestGlibc(versions []string) string {
	var newest []int
	best := ""
	for _, v := range versions {
		n, ok := strings.CutPrefix(v, "GLIBC_")
		if !ok {
			continue
		}
		parts, err := numbers(n)
		if err != nil {
			continue
		}
		if newest == nil || slices.Compare(parts, newest) > 0 {
			newest, best = parts, n
		}
	}
	return best
}

func numbers(s string) ([]int, error) {
	var out []int
	for _, p := range strings.Split(s, ".") {
		n, err := strconv.Atoi(p)
		if err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, nil
}

func hashFile(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", fmt.Errorf("%s: %w", path, err)
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// Parse reads a latest.json. A field it doesn't know is left out: a newer
// file must not stop an older install from reading it.
func Parse(data []byte) (*Latest, error) {
	var l Latest
	if err := json.Unmarshal(data, &l); err != nil {
		return nil, fmt.Errorf("latest.json: %w", err)
	}
	if !versionRE.MatchString(l.Version) || strings.HasPrefix(l.Version, "v") {
		return nil, fmt.Errorf("latest.json: the version is %q, not X.Y.Z", l.Version)
	}
	return &l, nil
}
