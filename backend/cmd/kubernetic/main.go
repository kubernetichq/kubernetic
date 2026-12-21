// Command kubernetic serves the IDP (the API and the UI embedded in it),
// or installs what it needs on the hub cluster.
//
//	kubernetic [serve]    serve on server.address
//	kubernetic install    install the CRDs and starting AccessPolicies on the hub
//	kubernetic github     serve GitHub's repositories and pull requests as a Kubernetes API
//	kubernetic licenses   print its license and the third-party notices it carries
//
// Configuration is built in: an application.yaml, or the file $CONFIG_FILE
// names, changes what it sets.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"slices"
	"sync/atomic"
	"syscall"
	"time"

	"k8s.io/client-go/rest"

	httpadapter "github.com/kubernetichq/kubernetic/backend/internal/adapters/http"
	"github.com/kubernetichq/kubernetic/backend/internal/adapters/kube"
	"github.com/kubernetichq/kubernetic/backend/internal/adapters/localstore"
	"github.com/kubernetichq/kubernetic/backend/internal/adapters/metrics"
	oidcadapter "github.com/kubernetichq/kubernetic/backend/internal/adapters/oidc"
	"github.com/kubernetichq/kubernetic/backend/internal/adapters/releases"
	"github.com/kubernetichq/kubernetic/backend/internal/adapters/wsl"
	"github.com/kubernetichq/kubernetic/backend/internal/app"
	"github.com/kubernetichq/kubernetic/backend/internal/config"
	"github.com/kubernetichq/kubernetic/backend/internal/domain"
	"github.com/kubernetichq/kubernetic/backend/manifests"
	"github.com/kubernetichq/kubernetic/backend/notices"
	"github.com/kubernetichq/kubernetic/backend/web"
)

// version is set at build time with -ldflags "-X main.version=…".
var version = "dev"

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	quietCanceled()
	if err := run(ctx, os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "kubernetic:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string) error {
	cmd := defaultCommand
	if len(args) > 0 && args[0] != "" && args[0][0] != '-' {
		cmd, args = args[0], args[1:]
	}
	if serverCommands {
		switch cmd {
		case "serve":
			return serve(ctx, args)
		case "install":
			return install(ctx, args)
		case "github":
			return github(ctx, args)
		}
	}
	switch {
	case cmd == wsl.ExecCommand && runtime.GOOS == "windows":
		// A credential plugin from WSL's kubeconfig, run by client-go.
		code, err := wsl.RunExec(args)
		if err != nil {
			return err
		}
		os.Exit(code)
	case cmd == "version":
		fmt.Println(version)
		return nil
	case cmd == "licenses":
		n, err := notices.Load()
		if err != nil {
			return err
		}
		fmt.Print(n.Text())
		return nil
	case cmd == "help":
		fmt.Print(usage)
		return nil
	}
	if ok, err := extraCommand(ctx, cmd, args); ok {
		return err
	}
	fmt.Fprint(os.Stderr, usage)
	return fmt.Errorf("unknown command %q", cmd)
}

// installOn loads the config and reaches the hub `install` installs on: the
// kubeconfig's context, or with inCluster the cluster this pod runs in, as its
// ServiceAccount. on names it, for the user.
func installOn(ctx context.Context, inCluster bool) (cfg config.Config, clusters app.Clusters, on string, err error) {
	if cfg, err = config.Load(); err != nil {
		return cfg, nil, "", err
	}
	if inCluster {
		pod, err := rest.InClusterConfig()
		if err != nil {
			return cfg, nil, "", fmt.Errorf("--in-cluster installs from a pod of the hub cluster: %w", err)
		}
		return cfg, kube.NewServiceAccountClusters(cfg.Hub.Name, pod, limits(cfg), nil), "the cluster this pod runs in", nil
	}
	k, err := kube.NewKubeconfigClusters(cfg.Hub.Name, cfg.Kubeconfig.Path, findWSL(ctx, cfg.Kubeconfig), cfg.Kubeconfig.Context, limits(cfg), kube.LoginCommands(cfg.Kubeconfig.Logins))
	if err != nil {
		return cfg, nil, "", err
	}
	return cfg, k, fmt.Sprintf("kubeconfig context %q", k.HubContext()), nil
}

// findWSL is the WSL distro whose kubeconfig is read too, on Windows where
// WSL is installed: the one kubeconfig.path is in, else kubeconfig.wsl's.
// Nil, and only Windows' own kubeconfig is read, when there is none to ask.
func findWSL(ctx context.Context, k config.Kubeconfig) *wsl.Distro {
	if runtime.GOOS != "windows" {
		return nil
	}
	distro, in := wsl.ParseRoot(k.Path)
	if !in {
		if !k.WSL.Enabled {
			return nil
		}
		distro = k.WSL.Distro
	}
	d, err := wsl.Find(ctx, distro)
	if errors.Is(err, wsl.ErrNotInstalled) {
		return nil
	}
	if err != nil {
		slog.Warn("reading WSL's kubeconfig: only Windows' own is read", "distro", distro, "err", err)
		return nil
	}
	slog.Info("reading WSL's kubeconfig too", "distro", d.Name, "files", d.KubeconfigFiles())
	return d
}

func limits(cfg config.Config) kube.Limits {
	return kube.Limits{QPS: cfg.KubeAPI.QPS, Burst: cfg.KubeAPI.Burst}
}

func serve(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	withToken := fs.Bool("token", false, "run locally, answer only the browser that opens the link printed at start, as the desktop app does")
	if err := fs.Parse(args); err != nil {
		return err
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	var opts serveOptions
	if *withToken {
		if cfg.Auth.Mode != config.AuthKubeconfig {
			return fmt.Errorf("--token is for running locally (auth.mode %s), not %s", config.AuthKubeconfig, cfg.Auth.Mode)
		}
		opts.token = httpadapter.NewLocalToken()
		opts.printLink = true
	}
	return runServer(ctx, cfg, opts)
}

// serveOptions is what runs the portal other than its config.
type serveOptions struct {
	// listener, when set, is where the portal serves, whatever
	// server.address says: the desktop app opens its own.
	listener net.Listener
	// token is what a browser must bring to be answered, run locally
	// (httpadapter.LocalToken): the desktop app's always, the CLI's with
	// --token. Empty: any request from this machine's browser is.
	token string
	// printLink prints the link carrying token to the terminal, once, never
	// to the log: `serve --token`, whose user opens it. The desktop app's
	// window opens it itself.
	printLink bool
	// app is the desktop app, which is offered its platform's download when
	// a newer version is out.
	app bool
	// findInstaller, in the desktop app, finds how it is updated where it is
	// (app.Updates.FindInstaller); quit then closes it, for the new one to
	// open.
	findInstaller func() (i app.UpdateInstaller, managedBy string)
	quit          func()
}

func runServer(ctx context.Context, cfg config.Config, opts serveOptions) error {
	ln := opts.listener
	if ln == nil {
		var err error
		if ln, err = net.Listen("tcp", cfg.Server.Address); err != nil {
			return err
		}
	}
	// What the config's file says doesn't move a listener given to us.
	pinned := opts.listener != nil
	if pinned {
		cfg.Server.Address = ln.Addr().String()
	}
	if _, err := notices.Load(); err != nil {
		// A binary run from source (make dev): /api/licenses answers 404.
		slog.Warn("no license notices to serve", "err", err)
	}
	idp := &server{ctx: ctx, metrics: metrics.NewRegistry(), token: opts.token, app: opts.app, findInstaller: opts.findInstaller, quit: opts.quit}
	logArgs, err := idp.apply(cfg)
	if err != nil {
		ln.Close()
		return err
	}
	srv := &http.Server{Handler: idp, ReadHeaderTimeout: 10 * time.Second}
	servers := []*http.Server{srv}
	if cfg.Metrics.Address != "" {
		servers = append(servers, &http.Server{Addr: cfg.Metrics.Address, Handler: idp.metrics.Handler(), ReadHeaderTimeout: 10 * time.Second})
		logArgs = append(logArgs, "metrics", cfg.Metrics.Address)
	}
	slog.Info("serving", append(logArgs, "config", config.Source())...)
	if opts.printLink {
		fmt.Fprintf(os.Stderr, "\nOpen the portal: %s\n\n", httpadapter.LocalLink(cfg.Server.Address, opts.token))
	}

	// A changed ConfigMap or Secret applies in place, sessions kept; only
	// what the listeners or the sessions are made of needs a new process.
	restart := make(chan string, 1)
	running := cfg
	go config.Watch(ctx, cfg, config.WatchInterval, slog.Default(), func(next config.Config) error {
		if pinned {
			next.Server.Address = running.Server.Address
		}
		if next.Server.Address != running.Server.Address || next.Metrics.Address != running.Metrics.Address || next.Auth.Mode != running.Auth.Mode {
			restart <- "server.address, metrics.address or auth.mode changed"
			return nil
		}
		// Where sessions are kept, and what seals them: a new key ends them all.
		if next.Auth.OIDC.SessionStore != running.Auth.OIDC.SessionStore || next.Auth.OIDC.SessionKey != running.Auth.OIDC.SessionKey {
			restart <- "auth.oidc.sessionStore or its key changed"
			return nil
		}
		logArgs, err := idp.apply(next)
		if err != nil {
			return err
		}
		running = next
		slog.Info("config reloaded", logArgs...)
		return nil
	})

	errc := make(chan error, len(servers))
	go func() { errc <- srv.Serve(ln) }()
	for _, s := range servers[1:] {
		go func() { errc <- s.ListenAndServe() }()
	}
	var why string
	var failed error
	select {
	case failed = <-errc:
	case why = <-restart:
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	for _, s := range servers {
		if err := s.Shutdown(shutdown); err != nil && !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	}
	if failed != nil {
		return failed
	}
	if why != "" {
		// Exiting with an error has Kubernetes start it again, on the new config.
		return fmt.Errorf("%s: exiting to restart with it", why)
	}
	return nil
}

// server is the IDP as one config makes it, rebuilt in place when the config
// changes: new requests go to the new handler, streams already open finish on
// the old one.
type server struct {
	ctx     context.Context
	handler atomic.Pointer[http.Handler]
	// stop ends the controllers of the config before.
	stop context.CancelFunc
	// sessions outlive a reload, in oidc mode, so nobody is signed out.
	sessions *app.Sessions
	// metrics outlive a reload too: a scrape finds the last pass's.
	metrics *metrics.Registry
	// forwards, run locally, outlive a reload: their ports stay open.
	forwards *app.PortForwards
	// token, run locally, is what the browser that opened the portal brings.
	token string
	// wsl is the WSL distro found for wslFor, asked once rather than on
	// every reload.
	wsl    *wsl.Distro
	wslFor *config.Kubeconfig
	// app is the desktop app; updates, what checks for a newer version,
	// made once and kept through reloads, which only turn it on or off.
	app     bool
	updates *app.Updates
	// findInstaller and quit are serveOptions'.
	findInstaller func() (i app.UpdateInstaller, managedBy string)
	quit          func()
}

// findWSL is findWSL's distro for k, asked again only when the config says
// something else about it.
func (s *server) findWSL(k config.Kubeconfig) *wsl.Distro {
	if s.wslFor == nil || s.wslFor.Path != k.Path || s.wslFor.WSL != k.WSL {
		s.wsl, s.wslFor = findWSL(s.ctx, k), &k
	}
	return s.wsl
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	(*s.handler.Load()).ServeHTTP(w, r)
}

// reachOthers reaches the clusters an installation on a cluster registers
// beside the hub's own, counting them through hubAPI: ee/'s (ee.go), nil in
// a build without it.
var reachOthers func(hub string, hubAPI app.ClusterAPI) kube.Remote

// apply builds the IDP for cfg and switches to it. Nothing changes when it
// fails: everything that can fail comes before the switch.
func (s *server) apply(cfg config.Config) (logArgs []any, err error) {
	// Where the portal's own objects are: the hub cluster, or run locally a
	// store on this machine, which no cluster is.
	hub := cfg.Hub.Name
	if cfg.Auth.Mode == config.AuthKubeconfig {
		hub = cfg.Store.Name
	}
	bundle, err := manifests.Load(hub)
	if err != nil {
		return nil, err
	}
	builtIns, err := app.NewBuiltIns(bundle.CRDs, bundle.BuiltIns)
	if err != nil {
		return nil, err
	}
	opts := httpadapter.Options{Version: version, UI: web.UI(), AuthMode: cfg.Auth.Mode}
	if n, err := notices.Load(); err == nil {
		opts.Licenses = &n
	}
	for _, k := range cfg.Actions.Create {
		opts.CreateKinds = append(opts.CreateKinds, httpadapter.KindModel{Group: k.Group, Kind: k.Kind})
	}
	// users is how requests reach clusters; controller, how the IDP's own
	// controllers do.
	var users, controller app.Clusters
	// follow, run locally, keeps up with the kubeconfig's contexts.
	var follow func(context.Context)
	// forwards, run locally, listen on this machine for its user.
	var forwards *app.PortForwards
	logArgs = []any{"auth", cfg.Auth.Mode, "version", version}
	switch cfg.Auth.Mode {
	case config.AuthKubeconfig:
		contexts, err := kube.NewKubeconfigContexts(cfg.Kubeconfig.Path, s.findWSL(cfg.Kubeconfig), limits(cfg), kube.LoginCommands(cfg.Kubeconfig.Logins))
		if err != nil {
			return nil, err
		}
		store, err := localstore.Open(cfg.Store.Path, builtIns.Types(), map[string][]domain.Object{"clusters": localstore.ContextClusters(contexts.Contexts())})
		if err != nil {
			return nil, err
		}
		clusters, err := localstore.NewClusters(hub, store, contexts)
		if err != nil {
			return nil, err
		}
		for _, h := range cfg.Store.Hubs {
			if !slices.ContainsFunc(contexts.Contexts(), func(c domain.ClusterCandidate) bool { return c.Name == h }) {
				return nil, fmt.Errorf("store.hubs: the kubeconfig has no context %q", h)
			}
		}
		// The controller runs here too, and writes what it finds to the store.
		users, controller = clusters, clusters
		follow = func(ctx context.Context) {
			if len(cfg.Store.Hubs) > 0 {
				go clusters.FollowHubs(ctx, cfg.Store.Hubs, localstore.HubInterval, cfg.FanOut.Timeout, slog.Default())
			}
			go store.Follow(ctx, localstore.StoreInterval, slog.Default())
			clusters.Follow(ctx, localstore.KubeconfigInterval, slog.Default())
		}
		if s.forwards == nil {
			s.forwards = app.NewPortForwards(s.ctx, slog.Default())
		}
		forwards = s.forwards
		opts.LocalOnly, opts.LocalToken, opts.LocalStore = true, s.token, store.Dir()
		// Never the token: the log may be a file (the desktop app's), and the
		// token is what keeps other processes on this machine out.
		logArgs = append(logArgs, "url", "http://"+cfg.Server.Address, "store", store.Dir(), "clusters", len(contexts.Contexts()))
	case config.AuthOIDC:
		inCluster, err := rest.InClusterConfig()
		if err != nil {
			return nil, fmt.Errorf("auth.mode oidc serves from inside the hub cluster: %w", err)
		}
		o := cfg.Auth.OIDC
		// Clusters other than the hub are reached through ee/, which counts
		// them on the hub as the pod's ServiceAccount; a build without it
		// reaches the hub alone.
		var remote kube.Remote
		if reachOthers != nil {
			counter, err := kube.NewCluster(cfg.Hub.Name, inCluster, limits(cfg))
			if err != nil {
				return nil, fmt.Errorf("hub %s: %w", cfg.Hub.Name, err)
			}
			remote = reachOthers(cfg.Hub.Name, counter)
		}
		oidcClusters := kube.NewOIDCClusters(cfg.Hub.Name, inCluster, limits(cfg), remote)
		// The pod's ServiceAccount is for the controllers only, never a user.
		users, controller = oidcClusters, kube.NewServiceAccountClusters(cfg.Hub.Name, inCluster, limits(cfg), remote)
		idp, err := oidcadapter.NewGoogle(s.ctx, o.ClientID, o.ClientSecret, o.CallbackURL(), o.AllowedDomains)
		if err != nil {
			return nil, err
		}
		if s.sessions == nil {
			sessions := app.NewSessions(idp, o.SessionMaxAge, oidcClusters.Forget)
			// Opt-in: kept through a restart, in a Secret beside the pod.
			if o.SessionStore.Secret != "" {
				namespace, err := kube.InClusterNamespace()
				if err != nil {
					return nil, err
				}
				store, err := kube.NewSecretSessions(s.ctx, inCluster, namespace, o.SessionStore.Secret)
				if err != nil {
					return nil, err
				}
				if err := sessions.Keep(store, []byte(o.SessionKey), slog.Default()); err != nil {
					return nil, err
				}
				logArgs = append(logArgs, "sessions", "secret/"+o.SessionStore.Secret)
			}
			s.sessions = sessions
			go s.sessions.Run(s.ctx, time.Minute)
		} else {
			s.sessions.Reconfigure(idp, o.SessionMaxAge, oidcClusters.Forget)
		}
		opts.Sessions, opts.PublicURL = s.sessions, o.PublicURL
		logArgs = append(logArgs, "hub", hub, "url", o.PublicURL, "listen", cfg.Server.Address)
	}
	// What this config runs (the handler's watch connections, the
	// controllers) ends when the next config takes its place: a watch left on
	// this one's store and clusters would never hear of what the next one's
	// controllers find.
	ctx, stop := context.WithCancel(s.ctx)
	opts.Lifetime = ctx
	if s.updates == nil {
		// Run locally it is the Desktop edition, in the app or a browser;
		// auth.mode changing restarts the process, so this one never does.
		edition := "desktop"
		if cfg.Auth.Mode == config.AuthOIDC {
			edition = "portal"
		}
		platform := runtime.GOOS + "-" + runtime.GOARCH
		// Run locally, the last check is kept on this machine, so starting
		// again the same day asks nothing; in a cluster, in memory.
		var checks app.UpdateChecks
		if cfg.Auth.Mode == config.AuthKubeconfig {
			if f, err := releases.DefaultCheckFile(); err == nil {
				checks = f
			}
		}
		s.updates = app.NewUpdates(releases.NewFeed(releases.URL, version, edition, platform), checks, version, platform, s.app)
		if s.findInstaller != nil {
			s.updates.FindInstaller(s.findInstaller, s.quit)
		}
		go s.updates.Run(s.ctx, app.UpdateInterval, slog.Default())
	}
	opts.Updates = s.updates
	if cfg.Auth.Mode == config.AuthKubeconfig {
		opts.CheckUpdates = func(ctx context.Context) error { return s.updates.CheckNow(ctx, slog.Default()) }
	}
	if s.findInstaller != nil {
		// Until the app ends, not the request, nor the config that made it.
		opts.InstallUpdate = func() error { return s.updates.Install(s.ctx, slog.Default()) }
	}
	handler := httpadapter.NewHandler(app.NewService(users, cfg.FanOut.Timeout, builtIns).WithPortForwards(forwards), opts)
	s.handler.Store(&handler)
	s.updates.SetEnabled(cfg.Updates.Check)

	if s.stop != nil {
		s.stop()
	}
	s.stop = stop
	go app.NewClusterStatusController(controller, cfg.Controllers.ClusterStatus.Interval, cfg.FanOut.Timeout, s.metrics, slog.Default()).Run(ctx)
	if follow != nil {
		go follow(ctx)
	}
	return logArgs, nil
}

func install(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("install", flag.ContinueOnError)
	admin := fs.String("admin", "", "user to make a subject of the platform-admins AccessPolicy (default: you, as the hub knows you)")
	replace := fs.Bool("replace", false, "also overwrite seed resources edited since install, and remove edited copies of built-ins an older install created, discarding the edits")
	yes := fs.Bool("yes", false, "don't ask for confirmation")
	inCluster := fs.Bool("in-cluster", false, "install on the cluster this pod runs in, as its ServiceAccount, as the Helm chart does: needs --admin")
	fs.Usage = func() {
		fmt.Fprint(fs.Output(), "Usage: kubernetic install [flags]\n\n"+
			"Applies the portal's CRDs on the hub, so it can hold your own Pages, views, forms,\n"+
			"Profiles and Themes and your customizations of the built-in ones, and creates\n"+
			"the starting AccessPolicies and the hub's own Cluster. Ones that exist are\n"+
			"updated to this version's seed unless someone has edited them since; --replace\n"+
			"overwrites those too. The built-ins themselves are served by the portal and not\n"+
			"installed: copies an older install created are removed unless edited, and\n"+
			"its admission policy goes. Safe to run again.\n\n")
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *inCluster && *admin == "" {
		// Else the pod's ServiceAccount would be the only platform admin.
		return errors.New("--in-cluster needs --admin: the user to make a platform admin, as the hub knows them")
	}
	cfg, clusters, on, err := installOn(ctx, *inCluster)
	if err != nil {
		return err
	}
	bundle, err := manifests.Load(cfg.Hub.Name)
	if err != nil {
		return err
	}
	fmt.Printf("Installing on %s, as hub %q.\n", on, cfg.Hub.Name)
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
