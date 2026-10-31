package main

import (
	"context"
	"crypto/tls"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"sync"
	"sync/atomic"
	"time"

	"k8s.io/client-go/rest"

	"github.com/harbur/kubernetic-portal/backend/internal/adapters/aggregated"
	githubadapter "github.com/harbur/kubernetic-portal/backend/internal/adapters/github"
	"github.com/harbur/kubernetic-portal/backend/internal/adapters/kube"
	"github.com/harbur/kubernetic-portal/backend/internal/adapters/metrics"
	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/config"
)

// frontProxyInterval is how often the API server's front-proxy CA is read again.
const frontProxyInterval = time.Minute

// github serves GitHub's repositories and open pull requests as a Kubernetes
// API, in the cluster, behind an APIService. It is apart from `serve` on
// purpose: it holds a GitHub token, which the portal itself must not.
func github(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("github", flag.ContinueOnError)
	if err := fs.Parse(args); err != nil {
		return err
	}
	cfg, err := config.LoadGitHubAPI()
	if err != nil {
		return err
	}
	inCluster, err := rest.InClusterConfig()
	if err != nil {
		return fmt.Errorf("github runs in the cluster whose API server it extends: %w", err)
	}
	delegated, err := kube.NewDelegated(inCluster)
	if err != nil {
		return err
	}
	frontProxy, err := delegated.FrontProxy(ctx)
	if err != nil {
		return err
	}
	var current atomic.Pointer[aggregated.FrontProxy]
	set := func(fp kube.FrontProxy) {
		current.Store(&aggregated.FrontProxy{CAs: fp.CAs, AllowedNames: fp.AllowedNames, UserHeaders: fp.UserHeaders, GroupHeaders: fp.GroupHeaders, ExtraPrefixes: fp.ExtraPrefixes})
	}
	set(frontProxy)
	go func() {
		t := time.NewTicker(frontProxyInterval)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				fp, err := delegated.FrontProxy(ctx)
				if err != nil {
					// The one it has stays in use.
					slog.Error("front proxy not refreshed", "error", err)
					continue
				}
				set(fp)
			}
		}
	}()

	orgs := make([]app.GitHubOrganization, len(cfg.Organizations))
	logged := make([]string, len(cfg.Organizations))
	for i, o := range cfg.Organizations {
		orgs[i] = app.GitHubOrganization{Owner: o.Owner, Namespace: o.Namespace}
		logged[i] = o.Owner + " in " + o.Namespace
	}
	catalog := app.NewGitHubCatalog(githubadapter.New(githubadapter.DefaultURL, cfg.Token), orgs, app.GitHubCache{TTL: cfg.Cache.TTL, IdleAfter: cfg.Cache.IdleAfter, MaxAge: cfg.Cache.MaxAge})
	go catalog.Run(ctx)
	api := aggregated.New(catalog, aggregated.FrontProxyCaller{Current: func() aggregated.FrontProxy { return *current.Load() }}, delegated)

	cert := &servingCert{certFile: cfg.Server.CertFile, keyFile: cfg.Server.KeyFile}
	if _, err := cert.get(nil); err != nil {
		return err
	}
	srv := &http.Server{
		Addr:              cfg.Server.Address,
		Handler:           api.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		// The certificate is asked for, and verified per request: the kubelet's probes carry none.
		TLSConfig: &tls.Config{MinVersion: tls.VersionTLS12, ClientAuth: tls.RequestClientCert, GetCertificate: cert.get},
	}
	logArgs := []any{"address", cfg.Server.Address, "api", aggregated.GroupVersion, "organizations", logged, "ttl", cfg.Cache.TTL.String(), "idleAfter", cfg.Cache.IdleAfter.String(), "maxAge", cfg.Cache.MaxAge.String(), "version", version}

	servers := []*http.Server{srv}
	errc := make(chan error, 2)
	go func() { errc <- srv.ListenAndServeTLS("", "") }()
	if cfg.Metrics.Address != "" {
		// Plain HTTP, apart from the API: Prometheus scrapes it, with no
		// front-proxy certificate to show.
		m := &http.Server{Addr: cfg.Metrics.Address, Handler: metrics.GitHubHandler(catalog), ReadHeaderTimeout: 10 * time.Second}
		servers = append(servers, m)
		logArgs = append(logArgs, "metrics", cfg.Metrics.Address)
		go func() { errc <- m.ListenAndServe() }()
	}
	slog.Info("serving GitHub", logArgs...)
	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	for _, s := range servers {
		if err := s.Shutdown(shutdown); err != nil && !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	}
	return nil
}

// servingCert is the serving certificate, read again when its file changes:
// cert-manager renews it in place.
type servingCert struct {
	certFile, keyFile string

	mu      sync.Mutex
	modTime time.Time
	cert    *tls.Certificate
}

func (s *servingCert) get(*tls.ClientHelloInfo) (*tls.Certificate, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	info, err := os.Stat(s.certFile)
	if err != nil {
		return nil, fmt.Errorf("server.certFile: %w", err)
	}
	if s.cert != nil && info.ModTime().Equal(s.modTime) {
		return s.cert, nil
	}
	cert, err := tls.LoadX509KeyPair(s.certFile, s.keyFile)
	if err != nil {
		if s.cert != nil {
			// Caught between the two files being replaced: the last one still serves.
			return s.cert, nil
		}
		return nil, fmt.Errorf("server.certFile and server.keyFile: %w", err)
	}
	s.cert, s.modTime = &cert, info.ModTime()
	return s.cert, nil
}
