package main

import (
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"time"
)

// logFileMax is how large the log may grow before the next start moves it
// aside (one older log is kept).
const logFileMax = 5 << 20

// logDir is where the desktop app keeps its log: started from Finder or the
// Start menu, nobody reads its stderr. macOS: ~/Library/Logs/Kubernetic;
// Windows: %LOCALAPPDATA%\Kubernetic\Logs; elsewhere $XDG_STATE_HOME (else
// ~/.local/state)/kubernetic.
func logDir() (string, error) {
	switch runtime.GOOS {
	case "darwin":
		home, err := os.UserHomeDir()
		return filepath.Join(home, "Library", "Logs", "Kubernetic"), err
	case "windows":
		dir, err := os.UserCacheDir() // %LOCALAPPDATA%
		return filepath.Join(dir, "Kubernetic", "Logs"), err
	default:
		if state := os.Getenv("XDG_STATE_HOME"); state != "" {
			return filepath.Join(state, "kubernetic"), nil
		}
		home, err := os.UserHomeDir()
		return filepath.Join(home, ".local", "state", "kubernetic"), err
	}
}

// teeToStderr writes to its file, and to stderr where there is one: a
// Windows GUI app (-H windowsgui) has none, and io.MultiWriter would stop at
// its first error, before the file.
type teeToStderr struct {
	f io.Writer
	// errFile records the first write to f that failed.
	errFile string
}

func (t teeToStderr) Write(p []byte) (int, error) {
	n, err := t.f.Write(p)
	if err != nil {
		if _, statErr := os.Stat(t.errFile); os.IsNotExist(statErr) {
			_ = os.WriteFile(t.errFile, []byte(err.Error()+"\n"), 0o600)
		}
	}
	if os.Stderr != nil {
		_, _ = os.Stderr.Write(p)
	}
	return n, err
}

// logToFile sends the server's log (slog) and client-go's (klog) to
// kubernetic.log in dir as well as stderr, and tells where. A log that can't
// be opened leaves stderr alone.
func logToFile(dir string) (string, func()) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		slog.Warn("no log file", "err", err)
		return "", func() {}
	}
	path := filepath.Join(dir, "kubernetic.log")
	if st, err := os.Stat(path); err == nil && st.Size() > logFileMax {
		_ = os.Rename(path, path+".1")
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		slog.Warn("no log file", "err", err)
		return "", func() {}
	}
	// Written as is, before any logger: a log that stays empty then means
	// this never ran, and a write that fails says why beside it.
	if _, err := fmt.Fprintf(f, "%s log opened: kubernetic %s, pid %d\n", time.Now().Format(time.RFC3339), version, os.Getpid()); err != nil {
		_ = os.WriteFile(path+".err", []byte(err.Error()+"\n"), 0o600)
	}
	w := teeToStderr{f, path + ".err"}
	slog.SetDefault(slog.New(slog.NewTextHandler(w, nil)))
	quietCanceledTo(w)
	return path, func() { f.Close() }
}
