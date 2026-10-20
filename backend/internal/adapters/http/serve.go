package http

import (
	"encoding/json"
	"errors"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"path"
	"strings"
)

// spa serves the built UI: a file when one matches the path, index.html for
// every other path, so the router in the browser can take it from there.
func spa(ui fs.FS) http.Handler {
	files := http.FileServerFS(ui)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if name != "" {
			if st, err := fs.Stat(ui, name); err == nil && !st.IsDir() {
				if strings.HasPrefix(name, "assets/") {
					// Vite fingerprints everything under assets/.
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				}
				files.ServeHTTP(w, r)
				return
			}
		}
		index, err := fs.ReadFile(ui, "index.html")
		if errors.Is(err, fs.ErrNotExist) {
			http.Error(w, "The UI is not built into this binary: run make build.", http.StatusNotFound)
			return
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(index)
	})
}

// noStore keeps what the API answers out of every HTTP cache, the browser's
// disk and proxies on the way: an answer is its caller's alone and may hold a
// Secret's values. The UI's own files are not the API's and stay cacheable.
func noStore(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Cache-Control", "no-store")
		}
		next.ServeHTTP(w, r)
	})
}

// localOnly refuses requests that could come from anywhere but this machine's
// own browser tab: a Host that isn't loopback (DNS rebinding) or an Origin
// that isn't the Host (another site posting to localhost). With a token, it
// also refuses what the browser that opened the portal didn't send (see
// localToken): anything else on this machine, another user's process too.
func localOnly(token string, next http.Handler) http.Handler {
	if token != "" {
		next = localToken(token, next)
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isLoopbackHost(r.Host) {
			writeError(w, &APIError{Status: http.StatusForbidden, Reason: "Forbidden", Message: "this server only answers on localhost"})
			return
		}
		if origin := r.Header.Get("Origin"); origin != "" {
			u, err := url.Parse(origin)
			if err != nil || u.Host != r.Host {
				writeError(w, &APIError{Status: http.StatusForbidden, Reason: "Forbidden", Message: "cross-origin requests are not allowed"})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func isLoopbackHost(hostport string) bool {
	host, _, err := net.SplitHostPort(hostport)
	if err != nil {
		host = hostport
	}
	host = strings.Trim(host, "[]")
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// statusOnce is the mux Huma registers its operations on: each answers
// through a writer that takes the first status only. Huma sets 499 on one
// whose caller left while it was written, after the status it sent already,
// which net/http logs each time as a superfluous WriteHeader call.
type statusOnce struct{ *http.ServeMux }

func (m statusOnce) HandleFunc(pattern string, handler func(http.ResponseWriter, *http.Request)) {
	m.ServeMux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
		handler(&statusOnceWriter{ResponseWriter: w}, r)
	})
}

type statusOnceWriter struct {
	http.ResponseWriter
	wrote bool
}

func (w *statusOnceWriter) WriteHeader(status int) {
	if w.wrote {
		return
	}
	// A 1xx is not the answer: another status follows it.
	w.wrote = status >= 200
	w.ResponseWriter.WriteHeader(status)
}

func (w *statusOnceWriter) Write(b []byte) (int, error) {
	w.wrote = true
	return w.ResponseWriter.Write(b)
}

// Unwrap is how http.ResponseController reaches the writer's deadlines and Flush.
func (w *statusOnceWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func writeError(w http.ResponseWriter, e *APIError) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(e.Status)
	_ = json.NewEncoder(w).Encode(e)
}
