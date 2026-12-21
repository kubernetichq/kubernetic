package selfupdate

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Signed by someone else, trusted as it is, a file is refused; unsigned too.
func TestVerifySignature(t *testing.T) {
	// Signed in the file itself, as Windows' own mostly aren't (a catalog).
	other := filepath.Join(os.Getenv("ProgramFiles(x86)"), "Microsoft", "Edge", "Application", "msedge.exe")
	if _, err := os.Stat(other); err != nil {
		t.Log("no Edge to check")
	} else if err := verifySignature(other); err == nil || !strings.Contains(err.Error(), "Microsoft Corporation") {
		t.Errorf("got %v", err)
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if err := verifySignature(exe); err == nil || !strings.Contains(err.Error(), "isn't signed") {
		t.Errorf("got %v", err)
	}
	// A released app, where there is one to check.
	if app := os.Getenv("KUBERNETIC_SIGNED_APP"); app != "" {
		if err := verifySignature(app); err != nil {
			t.Error(err)
		}
	}
}
