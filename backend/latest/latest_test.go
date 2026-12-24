package latest

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

const plist = `<dict>
  <key>LSMinimumSystemVersion</key>
  <string>11.0</string>
</dict>`

// apps writes stand-in desktop apps into a directory and returns their paths.
func apps(t *testing.T, names ...string) []string {
	t.Helper()
	dir := t.TempDir()
	var paths []string
	for _, n := range names {
		p := filepath.Join(dir, n)
		if err := os.WriteFile(p, []byte(n), 0o644); err != nil {
			t.Fatal(err)
		}
		paths = append(paths, p)
	}
	return paths
}

func TestMake(t *testing.T) {
	files := apps(t, "Kubernetic-5.2.0.dmg", "Kubernetic-5.2.0-windows-amd64.exe", "Kubernetic-5.2.0-windows-arm64.exe")
	l, err := Make("v5.2.0", "### Fixed\n\n- A fix.\n", []byte(plist), files)
	if err != nil {
		t.Fatal(err)
	}
	if l.Version != "5.2.0" || l.Notes != "### Fixed\n\n- A fix.\n" {
		t.Errorf("version %q, notes %q", l.Version, l.Notes)
	}
	mac := l.Platforms["darwin-arm64"]
	if mac != l.Platforms["darwin-amd64"] {
		t.Errorf("the universal .dmg isn't both Macs': %+v", l.Platforms)
	}
	if mac.URL != "https://github.com/kubernetichq/kubernetic/releases/download/v5.2.0/Kubernetic-5.2.0.dmg" {
		t.Errorf("url %s", mac.URL)
	}
	// sha256 of the file's content, "Kubernetic-5.2.0.dmg".
	if len(mac.SHA256) != 64 || mac.SHA256 == l.Platforms["windows-amd64"].SHA256 {
		t.Errorf("sha256 %s", mac.SHA256)
	}
	if mac.MinimumOS != (MinimumOS{"macOS", "11.0"}) || l.Platforms["windows-amd64"].MinimumOS != Windows10 {
		t.Errorf("minimum OS %+v", l.Platforms)
	}
	if arm := l.Platforms["windows-arm64"]; !strings.HasSuffix(arm.URL, "/v5.2.0/Kubernetic-5.2.0-windows-arm64.exe") || arm.SHA256 == l.Platforms["windows-amd64"].SHA256 {
		t.Errorf("Windows on Arm: %+v", arm)
	}
	b, err := l.JSON()
	if err != nil {
		t.Fatal(err)
	}
	back, err := Parse(b)
	if err != nil || back.Platforms["windows-amd64"] != l.Platforms["windows-amd64"] {
		t.Errorf("Parse(JSON()) = %+v, %v", back, err)
	}
	if !strings.Contains(string(b), `"minimumOs": {`) {
		t.Errorf("JSON:\n%s", b)
	}
}

func TestMakeRefuses(t *testing.T) {
	for name, c := range map[string]struct {
		version string
		plist   string
		files   []string
	}{
		"not a release":    {"dev", plist, apps(t, "Kubernetic-dev.dmg")},
		"another version":  {"v5.2.0", plist, apps(t, "Kubernetic-5.1.0.dmg")},
		"not an app":       {"v5.2.0", plist, apps(t, "Kubernetic-5.2.0-checksums.txt")},
		"no macOS minimum": {"v5.2.0", "<dict/>", apps(t, "Kubernetic-5.2.0.dmg")},
		"not a Linux app":  {"v5.2.0", plist, apps(t, "Kubernetic-5.2.0-linux-amd64")},
		"no app at all":    {"v5.2.0", plist, nil},
	} {
		if _, err := Make(c.version, "", []byte(c.plist), c.files); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
	files := apps(t, "Kubernetic-5.2.0-windows-amd64.exe")
	if _, err := Make("v5.2.0", "", []byte(plist), append(files, files[0])); err == nil {
		t.Error("the same platform twice: no error")
	}
}

func TestPrerelease(t *testing.T) {
	l, err := Make("v5.2.0-rc.1", "", []byte(plist), apps(t, "Kubernetic-5.2.0-rc.1.dmg"))
	if err != nil {
		t.Fatal(err)
	}
	if l.Version != "5.2.0-rc.1" || !strings.HasSuffix(l.Platforms["darwin-arm64"].URL, "/v5.2.0-rc.1/Kubernetic-5.2.0-rc.1.dmg") {
		t.Errorf("%+v", l)
	}
}

func TestCheck(t *testing.T) {
	l, err := Make("v5.2.0", "", []byte(plist), apps(t, "Kubernetic-5.2.0.dmg", "Kubernetic-5.2.0-windows-amd64.exe"))
	if err != nil {
		t.Fatal(err)
	}
	dmg, exe := l.Platforms["darwin-arm64"].SHA256, l.Platforms["windows-amd64"].SHA256
	ok := []Asset{
		{"CHANGELOG.md", "sha256:00"},
		{"Kubernetic-5.2.0.dmg", "sha256:" + dmg},
		{"Kubernetic-5.2.0-windows-amd64.exe", "sha256:" + exe},
	}
	if err := l.Check(ok); err != nil {
		t.Errorf("the apps as built: %v", err)
	}

	kept := []Asset{{"Kubernetic-5.2.0.dmg", "sha256:" + exe}, {"Kubernetic-5.2.0-windows-amd64.exe", "sha256:" + exe}}
	err = l.Check(kept)
	if err == nil || err.Error() != "the Release's Kubernetic-5.2.0.dmg isn't the one built here" {
		t.Errorf("an app kept from an earlier run: %v", err)
	}
	if err := l.Check(ok[1:2]); err == nil || !strings.Contains(err.Error(), "the Release has no Kubernetic-5.2.0-windows-amd64.exe") {
		t.Errorf("an app missing: %v", err)
	}
}

func TestNewestGlibc(t *testing.T) {
	got := NewestGlibc([]string{"", "GLIBC_2.2.5", "GLIBC_2.34", "GLIBC_PRIVATE", "GCC_3.0", "GLIBC_2.4", "GLIBC_2.17"})
	if got != "2.34" {
		t.Errorf("NewestGlibc = %q, want 2.34", got)
	}
	if got := NewestGlibc([]string{"GCC_3.0"}); got != "" {
		t.Errorf("no glibc: %q", got)
	}
}

// A real Linux binary that links glibc, where there is one: on Linux, with cgo.
func TestGlibcVersion(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("needs a Linux binary linked against glibc")
	}
	ls, err := exec.LookPath("ls")
	if err != nil {
		t.Skip(err)
	}
	v, err := GlibcVersion(ls)
	if err != nil {
		t.Skip(err) // musl (Alpine) has no glibc versions.
	}
	if !strings.HasPrefix(v, "2.") {
		t.Errorf("GlibcVersion(%s) = %q", ls, v)
	}
}
