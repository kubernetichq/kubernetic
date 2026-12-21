package selfupdate

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// The package managers this machine has, asked for real: each owns its own
// program, and none a file nobody packaged.
func TestManagerAsksThePackageManagers(t *testing.T) {
	t.Setenv("HOME", "/nobody") // nothing here is in it
	asked := 0
	for _, o := range owners {
		path, err := exec.LookPath(o[0])
		if err != nil {
			continue
		}
		if path, err = filepath.EvalSymlinks(path); err != nil {
			t.Fatal(err)
		}
		asked++
		if by := manager(path); by != "your package manager" {
			t.Errorf("%s: %s is installed by %q", o[0], path, by)
		}
	}
	if asked == 0 {
		t.Skip("no package manager here")
	}
	mine := filepath.Join(t.TempDir(), "kubernetic")
	if err := os.WriteFile(mine, nil, 0o755); err != nil {
		t.Fatal(err)
	}
	if by := manager(mine); by != "" {
		t.Errorf("a file of no package is installed by %q", by)
	}
}
