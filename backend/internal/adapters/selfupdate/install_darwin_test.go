package selfupdate

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

func command(t *testing.T, name string, args ...string) {
	t.Helper()
	if out, err := exec.Command(name, args...).CombinedOutput(); err != nil {
		t.Fatalf("%s: %v: %s", name, err, out)
	}
}

// fakeApp makes an app of ours by name and ID, signed by nobody (ad hoc).
func fakeApp(t *testing.T, app, version string) {
	t.Helper()
	macOS := filepath.Join(app, "Contents", "MacOS")
	if err := os.MkdirAll(macOS, 0o755); err != nil {
		t.Fatal(err)
	}
	command(t, "/bin/cp", "/usr/bin/true", filepath.Join(macOS, "kubernetic"))
	info, err := os.ReadFile("../../../../desktop/darwin/Info.plist")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(app, "Contents", "Info.plist"), []byte(strings.ReplaceAll(string(info), "VERSION", version)), 0o644); err != nil {
		t.Fatal(err)
	}
	command(t, "/usr/bin/codesign", "--force", "--sign", "-", app)
}

func installed(t *testing.T, app string) string {
	t.Helper()
	v, err := plist(t.Context(), app, "CFBundleShortVersionString")
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func serve(t *testing.T, dmg string) domain.Download {
	t.Helper()
	data, err := os.ReadFile(dmg)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(data)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.ServeFile(w, r, dmg) }))
	t.Cleanup(srv.Close)
	return domain.Download{URL: srv.URL + "/Kubernetic.dmg", SHA256: hex.EncodeToString(sum[:])}
}

// unmounted fails when a disk image from dir is still attached.
func unmounted(t *testing.T, dir string) {
	t.Helper()
	out, err := exec.Command("/usr/bin/hdiutil", "info").Output()
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(out), dir) {
		t.Errorf("a disk image from %s is still attached", dir)
	}
}

// alone fails when anything but the app is left in its folder.
func alone(t *testing.T, dir string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		t.Errorf("left behind: %v", entries)
	}
	unmounted(t, dir)
}

// A build with the right name, ID, version and checksum that our developer
// didn't sign is refused, and the app stays as it was.
func TestInstallRefusesAnotherSignature(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	app := filepath.Join(dir, "Kubernetic.app")
	fakeApp(t, app, "5.1.0")
	stage := t.TempDir()
	fakeApp(t, filepath.Join(stage, "Kubernetic.app"), "5.2.0")
	dmg := filepath.Join(t.TempDir(), "update.dmg")
	command(t, "/usr/bin/hdiutil", "create", "-quiet", "-srcfolder", stage, "-format", "UDZO", dmg)

	i, err := forApp(app, os.Environ())
	if err != nil {
		t.Fatal(err)
	}
	err = i.Install(t.Context(), "5.2.0", serve(t, dmg), func(int, bool) {})
	if err == nil || !strings.Contains(err.Error(), "isn't signed by Kubernetic's developer") {
		t.Fatalf("got %v", err)
	}
	if v := installed(t, app); v != "5.1.0" {
		t.Errorf("%s is installed", v)
	}
	if i.Relaunch() == nil {
		t.Error("relaunches with nothing installed")
	}
	alone(t, dir)
}

// With a released disk image ($KUBERNETIC_TEST_DMG, its version
// $KUBERNETIC_TEST_DMG_VERSION), which only our certificate signs: it takes
// the app's place, not as another version, nor once touched.
func TestInstallARelease(t *testing.T) {
	dmg, version := os.Getenv("KUBERNETIC_TEST_DMG"), os.Getenv("KUBERNETIC_TEST_DMG_VERSION")
	if dmg == "" {
		t.Skip("no KUBERNETIC_TEST_DMG")
	}
	t.Parallel()
	dir := t.TempDir()
	app := filepath.Join(dir, "Kubernetic.app")
	fakeApp(t, app, "5.0.0")
	i, err := forApp(app, os.Environ())
	if err != nil {
		t.Fatal(err)
	}
	d := serve(t, dmg)
	if err := i.Install(t.Context(), "99.0.0", d, func(int, bool) {}); err == nil || !strings.Contains(err.Error(), "not 99.0.0") {
		t.Fatalf("an older version passed for a newer one: %v", err)
	}
	alone(t, dir)
	if err := i.Install(t.Context(), version, d, func(int, bool) {}); err != nil {
		t.Fatal(err)
	}
	if v := installed(t, app); v != version {
		t.Fatalf("%s is installed", v)
	}
	unmounted(t, dir)
	if err := verify(t.Context(), app, version); err != nil {
		t.Fatal(err)
	}
	if v := installed(t, filepath.Join(i.staging, "Kubernetic.app")); v != "5.0.0" {
		t.Errorf("kept %s, not the one replaced", v)
	}
	if err := os.WriteFile(filepath.Join(app, "Contents", "Resources", "added"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := verify(t.Context(), app, version); err == nil {
		t.Error("a changed app passed")
	}
}

func TestNotInstallableWhereReadOnly(t *testing.T) {
	if _, err := New(nil); err == nil {
		t.Error("a test binary is in no app bundle")
	}
	dir := t.TempDir()
	app := filepath.Join(dir, "Kubernetic.app")
	if err := os.Mkdir(app, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(dir, 0o555); err != nil {
		t.Fatal(err)
	}
	defer os.Chmod(dir, 0o755)
	if _, err := forApp(app, os.Environ()); err == nil {
		t.Error("the folder can't be written to")
	}
}

// launchd runs 4.x's leftover job again: it must succeed, opening nothing.
func TestShipIt(t *testing.T) {
	opened := false
	was := open
	open = func(string) error { opened = true; return nil }
	defer func() { open = was }()
	if err := ShipIt([]string{"com.kubernetic.desktop.ShipIt", "/x/ShipItState.plist"}); err != nil || opened {
		t.Errorf("err %v, opened %v", err, opened)
	}
	if !IsShipIt("/Applications/Kubernetic.app/Contents/Frameworks/Squirrel.framework/Resources/ShipIt") || IsShipIt("/Applications/Kubernetic.app/Contents/MacOS/kubernetic") {
		t.Error("IsShipIt")
	}
}

// Given from the user to the user, since only root can give to another: what
// was given is told by its change time, which chown moves.
func TestGive(t *testing.T) {
	dir := t.TempDir()
	app, outside := filepath.Join(dir, "Kubernetic.app"), filepath.Join(dir, "outside")
	if err := os.MkdirAll(filepath.Join(app, "Contents", "MacOS"), 0o755); err != nil {
		t.Fatal(err)
	}
	inside, shared := filepath.Join(app, "Contents", "MacOS", "kubernetic"), filepath.Join(app, "Contents", "shared")
	for _, f := range []string{outside, inside} {
		if err := os.WriteFile(f, nil, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := errors.Join(os.Link(outside, shared), os.Symlink(outside, filepath.Join(app, "Contents", "link"))); err != nil {
		t.Fatal(err)
	}
	changed := func(p string) syscall.Timespec {
		info, err := os.Lstat(p)
		if err != nil {
			t.Fatal(err)
		}
		return info.Sys().(*syscall.Stat_t).Ctimespec
	}
	wasInside, wasOutside := changed(inside), changed(outside)
	time.Sleep(10 * time.Millisecond)
	me := uint32(os.Getuid())
	if err := give(app, me, me); err != nil {
		t.Fatal(err)
	}
	if changed(inside) == wasInside {
		t.Error("the app's binary wasn't given")
	}
	if changed(outside) != wasOutside {
		t.Error("a file outside the app was changed, through a link")
	}
	if err := give(app, me+1, me); err == nil {
		t.Error("took a folder that isn't the giver's")
	}
}

// The script Relaunch leaves behind, saying what it would open.
func TestRelaunchScript(t *testing.T) {
	script := strings.NewReplacer("/usr/bin/open", "/bin/echo", "-lt 300", "-lt 3").Replace(relaunch)
	// Names a shell would act on, were they not quoted.
	dir := filepath.Join(t.TempDir(), "a b; $(touch x) *")
	staging, app := filepath.Join(dir, "staging"), filepath.Join(dir, "Kubernetic.app")
	for _, p := range []string{staging, app} {
		if err := os.MkdirAll(p, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	old := exec.Command("/bin/sleep", "60")
	if err := old.Start(); err != nil {
		t.Fatal(err)
	}
	run := func() (string, error) {
		cmd := exec.Command("/bin/sh", "-c", script, "sh", strconv.Itoa(old.Process.Pid), staging, app)
		cmd.Env = []string{"PATH=/nonexistent"}
		out, err := cmd.Output()
		return strings.TrimSpace(string(out)), err
	}
	out, err := run()
	if err == nil || out != "" {
		t.Errorf("opened %q while the app still runs", out)
	}
	if _, err := os.Stat(staging); err != nil {
		t.Errorf("removed the files the app still runs from: %v", err)
	}
	old.Process.Kill()
	old.Wait()
	if out, err := run(); err != nil || out != app {
		t.Errorf("opened %q, %v", out, err)
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 1 || entries[0].Name() != "Kubernetic.app" {
		t.Errorf("left %v", entries)
	}
}
