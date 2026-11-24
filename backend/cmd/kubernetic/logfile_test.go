package main

import (
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// As in a Windows GUI app: writing to stderr fails. The log file still gets
// every line.
func TestLogFileWithoutStderr(t *testing.T) {
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	r.Close()
	w.Close()
	stderr, logger := os.Stderr, slog.Default()
	os.Stderr = w
	t.Cleanup(func() { os.Stderr = stderr; slog.SetDefault(logger); quietCanceled() })

	path, closeLog := logToFile(t.TempDir())
	slog.Info("signed in", "cluster", "ocp")
	closeLog()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(path) != "kubernetic.log" || !strings.Contains(string(b), "signed in") {
		t.Fatalf("log %s holds %q", path, b)
	}
}
