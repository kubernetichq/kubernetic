// Package selfupdate installs a newer desktop app in the running one's place
// and reopens it. On macOS (install_darwin.go) it uses what every Mac has
// (hdiutil, codesign, ditto) rather than Sparkle: one bundle with nothing
// nested, a feed of our own (latest.json) and Apple's signature to check
// leave a framework little to do. On Windows and Linux (install_exe.go) the
// app is one file, swapped for the new one. Where it can't be replaced New
// says so, and the app offers the download instead, or says which package
// manager to update it with (ManagedError).
package selfupdate

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// ErrUnsupported is a platform, or a place, the app can't replace itself in.
var ErrUnsupported = errors.New("the app can't update itself here")

// ManagedError is an app a package manager installed: replaced behind its
// back, what the manager has on record would be wrong, and its next upgrade
// would undo ours.
type ManagedError struct {
	// By is the manager, as it follows "installed by": Homebrew, your
	// package manager.
	By string
}

func (e *ManagedError) Error() string { return "the app was installed by " + e.By }

func (e *ManagedError) Unwrap() error { return ErrUnsupported }

// RelaunchCommand is what the old app starts the new one with on Windows and
// Linux, with its process ID and the folder it leaves behind (AfterUpdate).
// Every later version must go on answering it, or an update to that version
// won't reopen.
const RelaunchCommand = "after-update"

const (
	// maxDownload is more than an app will ever be.
	maxDownload = 1 << 30
	// downloadTimeout gives a slow line its time, and a stalled one an end.
	downloadTimeout = 30 * time.Minute
)

// IsShipIt is whether the app was started, by the name arg0, as Kubernetic
// 4.x's updater (ShipIt).
func IsShipIt(arg0 string) bool { return filepath.Base(arg0) == "ShipIt" }

// download writes url to path, saying each new percent, and fails unless
// what came is sum (SHA-256, hex).
func download(ctx context.Context, url, sum, path string, percent func(int)) (err error) {
	ctx, cancel := context.WithTimeout(ctx, downloadTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return fmt.Errorf("downloading the update: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("downloading the update: %s", resp.Status)
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, f.Close()) }()
	h := sha256.New()
	p := &progress{total: resp.ContentLength, percent: percent}
	n, err := io.Copy(io.MultiWriter(f, h, p), io.LimitReader(resp.Body, maxDownload+1))
	if err != nil {
		return fmt.Errorf("downloading the update: %w", err)
	}
	if n > maxDownload {
		return errors.New("the update is larger than any app of ours")
	}
	if got := hex.EncodeToString(h.Sum(nil)); !strings.EqualFold(got, sum) {
		return errors.New("the download isn't the file that was released (its checksum differs)")
	}
	return nil
}

// progress says each new percent of total written to it; none when the
// server doesn't say the total.
type progress struct {
	total, done int64
	last        int
	percent     func(int)
}

func (p *progress) Write(b []byte) (int, error) {
	p.done += int64(len(b))
	if p.total > 0 {
		if now := int(min(p.done*100/p.total, 100)); now != p.last {
			p.last = now
			p.percent(now)
		}
	}
	return len(b), nil
}

// output runs cmd, its error what it said.
func output(cmd *exec.Cmd) ([]byte, error) {
	var out, errOut bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errOut
	if err := cmd.Run(); err != nil {
		if said := strings.TrimSpace(errOut.String()); said != "" {
			err = errors.New(said)
		}
		return out.Bytes(), fmt.Errorf("%s: %w", filepath.Base(cmd.Path), err)
	}
	return out.Bytes(), nil
}

// olderThan is whether version a ("15.6.1") is before b ("26.0").
func olderThan(a, b string) (bool, error) {
	x, y := strings.Split(a, "."), strings.Split(b, ".")
	for i := range max(len(x), len(y)) {
		var n [2]int
		for j, parts := range [][]string{x, y} {
			if i < len(parts) {
				v, err := strconv.Atoi(parts[i])
				if err != nil {
					return false, fmt.Errorf("not a version: %s", strings.Join(parts, "."))
				}
				n[j] = v
			}
		}
		if n[0] != n[1] {
			return n[0] < n[1], nil
		}
	}
	return false, nil
}
