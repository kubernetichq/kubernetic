//go:build windows || linux

package selfupdate

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// The test binary stands for the app: the old one, the new one, and the new
// one started after the update.
func TestMain(m *testing.M) {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "version":
			fmt.Println("v" + os.Getenv("TEST_VERSION"))
			return
		case "old":
			old()
			return
		case RelaunchCommand:
			said := "ok"
			if err := AfterUpdate(os.Args[2:]); err != nil {
				said = err.Error()
			}
			if _, err := os.Stat(os.Getenv("TEST_OUT") + ".ended"); err != nil {
				said += ", before the old one ended"
			}
			os.WriteFile(os.Getenv("TEST_OUT"), []byte(said), 0o600)
			return
		}
	}
	os.Exit(m.Run())
}

// old is an app that updates itself, reopens, and takes a moment to end.
func old() {
	fail := func(err error) {
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}
	i, err := New(os.Environ())
	fail(err)
	d := domain.Download{URL: os.Getenv("TEST_URL"), SHA256: os.Getenv("TEST_SHA")}
	staging, err := os.MkdirTemp(filepath.Dir(i.exe), stagingPrefix)
	fail(err)
	next := filepath.Join(staging, "Kubernetic.exe")
	fail(download(context.Background(), d.URL, d.SHA256, next, func(int) {}))
	fail(os.Chmod(next, 0o755))
	// Install, but for the signature the test binary hasn't.
	fail(i.try(context.Background(), next, os.Getenv("TEST_VERSION")))
	fail(swap(next, i.exe, staging))
	i.staging = staging
	fail(i.Relaunch())
	time.Sleep(500 * time.Millisecond)
	os.WriteFile(os.Getenv("TEST_OUT")+".ended", nil, 0o600)
}

// serve serves content, and says its address and checksum.
func serve(t *testing.T, content []byte) domain.Download {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write(content) }))
	t.Cleanup(srv.Close)
	sum := sha256.Sum256(content)
	return domain.Download{URL: srv.URL, SHA256: hex.EncodeToString(sum[:])}
}

func self(t *testing.T) []byte {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(exe)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func staged(t *testing.T, dir string) []string {
	t.Helper()
	left, err := filepath.Glob(filepath.Join(dir, stagingPrefix+"*"))
	if err != nil {
		t.Fatal(err)
	}
	return left
}

// The running app is replaced, and the new one goes on only once it ended.
func TestUpdateAndRelaunch(t *testing.T) {
	dir := t.TempDir()
	app := filepath.Join(dir, "Kubernetic-5.1.0-windows-amd64.exe")
	bin := self(t)
	if err := os.WriteFile(app, bin, 0o755); err != nil {
		t.Fatal(err)
	}
	next := append(bin[:len(bin):len(bin)], "the new one"...)
	d := serve(t, next)
	out := filepath.Join(t.TempDir(), "out")
	cmd := exec.Command(app, "old")
	cmd.Env = append(os.Environ(), "TEST_URL="+d.URL, "TEST_SHA="+d.SHA256, "TEST_VERSION=5.2.0", "TEST_OUT="+out)
	if said, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, said)
	}
	var said []byte
	for end := time.Now().Add(20 * time.Second); time.Now().Before(end) && len(said) == 0; time.Sleep(20 * time.Millisecond) {
		said, _ = os.ReadFile(out)
	}
	if string(said) != "ok" {
		t.Fatalf("the new app said %q", said)
	}
	if got, err := os.ReadFile(app); err != nil || len(got) != len(next) {
		t.Fatalf("the app wasn't replaced: %d bytes, %v", len(got), err)
	}
	if left := staged(t, dir); len(left) > 0 {
		t.Fatalf("left behind: %v", left)
	}
}

// Whatever is wrong with an update, the app stays as it was.
func TestInstallRefuses(t *testing.T) {
	t.Setenv("TEST_VERSION", "5.1.0")
	good := serve(t, self(t))
	broken := serve(t, []byte("no program"))
	cases := map[string]struct {
		d    domain.Download
		want string
	}{
		"another file":  {domain.Download{URL: good.URL, SHA256: broken.SHA256}, "checksum"},
		"not a program": {broken, "doesn't run"},
		"older version": {good, "is version 5.1.0, not 5.2.0"},
	}
	for name, c := range cases {
		if runtime.GOOS == "windows" && c.want != "checksum" {
			c.want = "signed" // refused before it is run
		}
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			exe := filepath.Join(dir, "Kubernetic")
			if err := os.WriteFile(exe, []byte("old"), 0o755); err != nil {
				t.Fatal(err)
			}
			i, err := forExe(exe, nil)
			if err != nil {
				t.Fatal(err)
			}
			if err := i.Install(t.Context(), "5.2.0", c.d, func(int, bool) {}); err == nil || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("got %v", err)
			}
			if got, _ := os.ReadFile(exe); string(got) != "old" {
				t.Fatal("the app was changed")
			}
			if left := staged(t, dir); len(left) > 0 {
				t.Fatalf("left behind: %v", left)
			}
			if i.Relaunch() == nil {
				t.Fatal("relaunched with nothing installed")
			}
		})
	}
}

func TestNewSaysWhyNot(t *testing.T) {
	by := ""
	for folder, m := range managed {
		by = m
		_, err := forExe(filepath.FromSlash("/x"+strings.ToUpper(folder)+"/kubernetic"), nil)
		if e, ok := errors.AsType[*ManagedError](err); !ok || e.By != by || !errors.Is(err, ErrUnsupported) {
			t.Errorf("%s: got %v", folder, err)
		}
	}
	if _, err := forExe(filepath.Join(t.TempDir(), "gone", "kubernetic"), nil); !errors.Is(err, ErrUnsupported) {
		t.Errorf("got %v", err)
	}
}

// It removes an update's folder beside the app, and no other.
func TestAfterUpdateRemovesOnlyAnUpdate(t *testing.T) {
	dir := t.TempDir()
	for _, args := range [][]string{nil, {"x", dir}, {strconv.Itoa(1 << 22), dir}} {
		if AfterUpdate(args) == nil {
			t.Errorf("%v accepted", args)
		}
	}
	if _, err := os.Stat(dir); err != nil {
		t.Fatal(err)
	}
}
