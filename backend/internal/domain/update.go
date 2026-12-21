package domain

import (
	"regexp"
	"strconv"
)

// Release is the latest version of Kubernetic, as latest.json says
// (backend/latest): what every install checks for a newer one.
type Release struct {
	// Version is X.Y.Z.
	Version string
	// Notes are the version's section of CHANGELOG.md, Markdown.
	Notes string
	// URL is the version's GitHub Release: its notes, and every download.
	URL string
	// Downloads are the desktop apps, by GOOS-GOARCH.
	Downloads map[string]Download
}

// Download is one platform's desktop app.
type Download struct {
	URL string
	// SHA256 is the file's, in hex; "" when unknown (a check kept by a
	// version that didn't keep it), which is never installed.
	SHA256 string
	// MinimumOS is what it needs to run, as people say it: "macOS 11.0".
	MinimumOS string
}

// Update is a release newer than the version running.
type Update struct {
	Version string
	Notes   string
	URL     string
	// Download is this platform's desktop app: only for the desktop app, and
	// only when the release has one for its platform, and ManagedBy is "".
	Download *Download
	// ManagedBy is the package manager that installed the desktop app, to
	// update it with, as it follows "installed by"; "" when none did.
	ManagedBy string
	// Undecided is while the desktop app is still finding out how it is
	// updated where it is: Download, ManagedBy and Installable say nothing yet.
	Undecided bool
	// Installable is whether the app can install Download in its own place
	// and reopen: only where the platform and where the app is allow it.
	Installable bool
	// Install is how far installing it has got; nil when nobody asked.
	Install *UpdateInstall
}

// UpdatePhase is where installing an update has got.
type UpdatePhase string

const (
	UpdateDownloading UpdatePhase = "downloading"
	// UpdateInstalling checks the download and puts it in the app's place.
	UpdateInstalling UpdatePhase = "installing"
	// UpdateRestarting is after it: the app quits, and the new one opens.
	UpdateRestarting UpdatePhase = "restarting"
	// UpdateFailed left the app as it was.
	UpdateFailed UpdatePhase = "failed"
)

// UpdateInstall is an update being installed.
type UpdateInstall struct {
	Phase UpdatePhase
	// Percent is how much is downloaded, 0 to 100.
	Percent int
	// Error says why it failed.
	Error string
}

var releaseRE = regexp.MustCompile(`^v?(\d+)\.(\d+)\.(\d+)$`)

// ReleaseVersion is v (X.Y.Z or vX.Y.Z) as numbers, and whether it is a
// release at all: a build from source between tags (v5.1.0-3-gabc1234,
// -dirty, dev) is none, and never newer or older than one.
func ReleaseVersion(v string) ([3]int, bool) {
	m := releaseRE.FindStringSubmatch(v)
	if m == nil {
		return [3]int{}, false
	}
	var n [3]int
	for i := range n {
		x, err := strconv.Atoi(m[i+1])
		if err != nil {
			return [3]int{}, false
		}
		n[i] = x
	}
	return n, true
}

// Newer says whether release a is newer than release b; false when either
// isn't one.
func Newer(a, b string) bool {
	x, ok := ReleaseVersion(a)
	if !ok {
		return false
	}
	y, ok := ReleaseVersion(b)
	if !ok {
		return false
	}
	for i := range x {
		if x[i] != y[i] {
			return x[i] > y[i]
		}
	}
	return false
}
