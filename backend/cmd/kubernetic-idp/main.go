// Command kubernetic-idp serves the IDP (the API and the UI embedded in it),
// or installs what it needs on the hub cluster.
//
//	kubernetic-idp [serve]    serve on server.address
//	kubernetic-idp install    install the CRDs and starting AccessPolicies on the hub
//
// Configuration comes from application.yaml, or the file $CONFIG_FILE names.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"k8s.io/client-go/rest"

	httpadapter "github.com/dkapanidis/kubernetic-idp/backend/internal/adapters/http"
	"github.com/dkapanidis/kubernetic-idp/backend/internal/adapters/kube"
	oidcadapter "github.com/dkapanidis/kubernetic-idp/backend/internal/adapters/oidc"
	"github.com/dkapanidis/kubernetic-idp/backend/internal/app"
	"github.com/dkapanidis/kubernetic-idp/backend/internal/config"
	"github.com/dkapanidis/kubernetic-idp/backend/manifests"
	"github.com/dkapanidis/kubernetic-idp/backend/web"
)

// version is set at build time with -ldflags "-X main.version=…".
var version = "dev"

const usage = `Usage: kubernetic-idp [command] [flags]

Commands:
  serve     Serve the IDP: the API, its docs at /docs, and the UI (default)
  install   Install the IDP's CRDs and starting AccessPolicies on the hub
  version   Print the version

Configuration is read from application.yaml, or the file $CONFIG_FILE names.
`

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "kubernetic-idp:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string) error {
	cmd := "serve"
	if len(args) > 0 && args[0] != "" && args[0][0] != '-' {
		cmd, args = args[0], args[1:]
	}
	switch cmd {
	case "serve":
		return serve(ctx, args)
	case "install":
		return install(ctx, args)
	case "version":
		fmt.Println(version)
		return nil
	case "help":
		fmt.Print(usage)
		return nil
	default:
		fmt.Fprint(os.Stderr, usage)
		return fmt.Errorf("unknown command %q", cmd)
	}
}

// connect loads the config and the clusters it points at: all a command needs.
func connect() (config.Config, *kube.KubeconfigClusters, error) {
	cfg, err := config.Load()
	if err != nil {
		return cfg, nil, err
	}
	clusters, err := kube.NewKubeconfigClusters(cfg.Hub.Name, cfg.Kubeconfig.Path, cfg.Kubeconfig.Context, limits(cfg), kube.LoginCommands(cfg.Kubeconfig.Logins))
	return cfg, clusters, err
}

func limits(cfg config.Config) kube.Limits {
	return kube.Limits{QPS: cfg.KubeAPI.QPS, Burst: cfg.KubeAPI.Burst}
}

func serve(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	if err := fs.Parse(args); err != nil {
		return err
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	bundle, err := manifests.Load(cfg.Hub.Name)
	if err != nil {
		return err
	}
	builtIns, err := app.NewBuiltIns(bundle.CRDs, bundle.BuiltIns)
	if err != nil {
		return err
	}
	opts := httpadapter.Options{Version: version, UI: web.UI(), AuthMode: cfg.Auth.Mode}
	// users is how requests reach clusters; controller, how the IDP's own
	// controllers do.
	var users, controller app.Clusters
	logArgs := []any{"hub", cfg.Hub.Name, "auth", cfg.Auth.Mode, "version", version}
	switch cfg.Auth.Mode {
	case config.AuthKubeconfig:
		_, clusters, err := connect()
		if err != nil {
			return err
		}
		// The controller writes as you, like every other request.
		users, controller = clusters, clusters
		opts.LocalOnly = true
		logArgs = append(logArgs, "url", "http://"+cfg.Server.Address, "kubeconfigContext", clusters.HubContext())
	case config.AuthOIDC:
		inCluster, err := rest.InClusterConfig()
		if err != nil {
			return fmt.Errorf("auth.mode oidc serves from inside the hub cluster: %w", err)
		}
		o := cfg.Auth.OIDC
		oidcClusters := kube.NewOIDCClusters(cfg.Hub.Name, inCluster, limits(cfg))
		// The pod's ServiceAccount is for the controllers only, never a user.
		users, controller = oidcClusters, kube.NewServiceAccountClusters(cfg.Hub.Name, inCluster, limits(cfg))
		idp, err := oidcadapter.NewGoogle(ctx, o.ClientID, o.ClientSecret, o.CallbackURL(), o.AllowedDomains)
		if err != nil {
			return err
		}
		sessions := app.NewSessions(idp, o.SessionMaxAge, oidcClusters.Forget)
		go sessions.Run(ctx, time.Minute)
		opts.Sessions, opts.PublicURL = sessions, o.PublicURL
		logArgs = append(logArgs, "url", o.PublicURL, "listen", cfg.Server.Address)
	}
	handler := httpadapter.NewHandler(app.NewService(users, cfg.FanOut.Timeout, builtIns), opts)
	go app.NewClusterStatusController(controller, cfg.Controllers.ClusterStatus.Interval, cfg.FanOut.Timeout, slog.Default()).Run(ctx)
	srv := &http.Server{Addr: cfg.Server.Address, Handler: handler, ReadHeaderTimeout: 10 * time.Second}

	slog.Info("serving", logArgs...)
	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdown); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func install(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("install", flag.ContinueOnError)
	admin := fs.String("admin", "", "user to make a subject of the platform-admins AccessPolicy (default: you, as the hub knows you)")
	replace := fs.Bool("replace", false, "also overwrite seed resources edited since install, and remove edited copies of built-ins an older install created, discarding the edits")
	yes := fs.Bool("yes", false, "don't ask for confirmation")
	fs.Usage = func() {
		fmt.Fprint(fs.Output(), "Usage: kubernetic-idp install [flags]\n\n"+
			"Applies the IDP's CRDs on the hub, so it can hold your own Pages, views, forms,\n"+
			"Profiles and Themes and your customizations of the built-in ones, and creates\n"+
			"the starting AccessPolicies and the hub's own Cluster. Ones that exist are\n"+
			"updated to this version's seed unless someone has edited them since; --replace\n"+
			"overwrites those too. The built-ins themselves are served by the IDP and not\n"+
			"installed: copies an older install created are removed unless edited, and\n"+
			"its admission policy goes. Safe to run again.\n\n")
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		return err
	}
	cfg, clusters, err := connect()
	if err != nil {
		return err
	}
	bundle, err := manifests.Load(cfg.Hub.Name)
	if err != nil {
		return err
	}
	fmt.Printf("Installing on kubeconfig context %q, as hub %q.\n", clusters.HubContext(), cfg.Hub.Name)
	if !*yes {
		fmt.Print("Continue? [y/N] ")
		var answer string
		_, _ = fmt.Scanln(&answer)
		if answer != "y" && answer != "Y" && answer != "yes" {
			return errors.New("cancelled")
		}
	}
	return app.NewInstaller(clusters).Install(ctx, bundle, app.InstallOptions{Admin: *admin, Replace: *replace}, func(s app.InstallStep) {
		fmt.Printf("  %-32s %-40s %s\n", s.Kind, s.Name, s.Action)
	})
}
