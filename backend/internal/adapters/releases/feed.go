// Package releases reads latest.json (backend/latest) from
// www.kubernetic.com, where every install learns of a newer version.
package releases

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
	"github.com/kubernetichq/kubernetic/backend/latest"
)

// URL is latest.json's: a Worker serves the latest GitHub Release's.
const URL = "https://www.kubernetic.com/desktop/latest.json"

// maxSize is more than latest.json will ever be: its notes are one version's.
const maxSize = 1 << 20

// Feed asks url for the latest release, saying only which version, edition
// and platform ask: no identifier, nothing about the user or their clusters.
type Feed struct {
	url    string
	client *http.Client
	// query is what the request says about who asks.
	query     url.Values
	userAgent string
}

// NewFeed reads url (URL) for version (as built), edition (desktop or
// portal) on platform (GOOS-GOARCH).
func NewFeed(feedURL, version, edition, platform string) *Feed {
	v := strings.TrimPrefix(version, "v")
	return &Feed{
		url:       feedURL,
		client:    &http.Client{Timeout: 30 * time.Second},
		query:     url.Values{"version": {v}, "edition": {edition}, "platform": {platform}},
		userAgent: "kubernetic/" + v,
	}
}

func (f *Feed) Latest(ctx context.Context) (domain.Release, error) {
	u, err := url.Parse(f.url)
	if err != nil {
		return domain.Release{}, err
	}
	u.RawQuery = f.query.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return domain.Release{}, err
	}
	req.Header.Set("User-Agent", f.userAgent)
	req.Header.Set("Accept", "application/json")
	resp, err := f.client.Do(req)
	if err != nil {
		return domain.Release{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return domain.Release{}, fmt.Errorf("%s: %s", f.url, resp.Status)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxSize+1))
	if err != nil {
		return domain.Release{}, fmt.Errorf("%s: %w", f.url, err)
	}
	if len(data) > maxSize {
		return domain.Release{}, fmt.Errorf("%s: larger than %d bytes", f.url, maxSize)
	}
	l, err := latest.Parse(data)
	if err != nil {
		return domain.Release{}, err
	}
	return Release(l), nil
}

// Release is what l says, as the portal shows it.
func Release(l *latest.Latest) domain.Release {
	r := domain.Release{Version: l.Version, Notes: l.Notes, Downloads: map[string]domain.Download{}}
	for p, d := range l.Platforms {
		min := ""
		if d.MinimumOS.Name != "" && d.MinimumOS.Version != "" {
			min = d.MinimumOS.Name + " " + d.MinimumOS.Version
		}
		r.Downloads[p] = domain.Download{URL: d.URL, SHA256: d.SHA256, MinimumOS: min}
	}
	return Sanitize(r)
}

// Sanitize keeps of r only links to its own GitHub Release: the page, and
// the files attached to it. What the UI opens is never taken on trust, from
// the network or a file.
func Sanitize(r domain.Release) domain.Release {
	out := domain.Release{Version: r.Version, Notes: r.Notes, URL: latest.Repo + "/releases/tag/v" + r.Version, Downloads: map[string]domain.Download{}}
	for p, d := range r.Downloads {
		if strings.HasPrefix(d.URL, latest.Repo+"/releases/download/") {
			out.Downloads[p] = d
		}
	}
	return out
}
