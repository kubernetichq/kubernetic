# kubernetic

Kubernetic: one portal for every Kubernetes resource, on every cluster. What
it is, its category, is "the Kubernetes-native developer portal" ("for your
desktop or your whole team", where both editions need naming), never
abbreviated: Kubernetic is its short form. Never "Internal Developer
Portal", which names the Portal edition alone and invites a comparison with
Backstage, nor "next-gen" or the like. Its user-facing name is always
"Kubernetic" (or "the portal"), never "Kubernetic Portal", nor "IDP", which
readers also take for identity provider or Internal Developer Platform. It comes in two
editions, never products of their own: the Desktop edition (the app, run
locally, free) and the Portal edition (any installation on a cluster, in two
tiers, Free and Premium, the paid one `ee/` with a license key), so "Portal" names an
edition and never stands beside "Kubernetic" as a name. The repo
(`kubernetichq/kubernetic`), Go module, image (`ghcr.io/kubernetichq/kubernetic`,
its binary `/kubernetic`), demo package (`@kubernetichq/kubernetic-demo`),
metrics (`kubernetic_*`), the binary, `backend/cmd/`, the CLI release assets,
the field manager and the `managed-by` label are all `kubernetic`. `idp`
stays only in code identifiers and paths inside it. The API group (and label and annotation prefix) is `portal.kubernetic.com`, the kubectl
category `portal`.

`ui/` is the React app; `backend/` is the Go server (Huma, client-go, hexagonal) that embeds the built
UI and seed. `make build` builds `bin/kubernetic`; `make` lists the rest
(`run`, `dev`, `demo`, `install-hub`, `test`). Every Makefile target carries a
`## description` under a `##@ Section`, which `make help` prints.
CI is `.github/workflows/ci.yml`: tests on every PR and push, an image on
`main` and `v*` tags, and on `v*` tags a GitHub Release with the CLI
binaries from `make dist`. Releasing is `make release` on main, from a Mac
(`scripts/release.sh`): it asks the version (a revision, minor or major bump
of the latest tag, in a menu; `VERSION=vX.Y.Z` skips it), pushes the tag, builds every
desktop app meanwhile (`make desktop-dist`: the macOS app needs the Mac's
certificate, the Windows one `az`'s sign-in to Azure Artifact Signing), waits for CI's release job and attaches them
(`desktop-publish`, keeping what the Release has), then `latest.json`
(`backend/latest`: what every install reads, through
www.kubernetic.com/desktop/latest.json, to learn of a newer version), only once
each app it names is the Release's, and last makes it GitHub's latest (CI
creates it with `--latest=false`, so the website's downloads and
`releases/latest` stay on the version before until every app is there). Rerun
it after a failure.
**`CHANGELOG.md` is the one source of release notes** (Keep a Changelog;
`backend/changelog`, whose test checks the file): a pull request users will
notice adds its line under "Unreleased", in their words, never a dependency
bump. `make release` moves those lines under the version in a "Release
vX.Y.Z" commit on main, which it tags; CI's release job takes that section as
the Release's body (never `--generate-notes`) and attaches the file without
"Unreleased" (`make dist`), which the website's changelog reads from
`releases/latest/download/CHANGELOG.md`.
Outside contributions are merged only once their authors sign the CLA
(`CLA.md`, checked by `.github/workflows/cla.yml`, signatures on the
`cla-signatures` branch): never merge past that check. The core is
Apache-2.0 and `ee/` (and `backend/ee/`, `ui/src/ee/`) under `ee/LICENSE`.
Go's `ee/` is `backend/ee/` (Go's `internal` keeps it in the module). The
core never imports it: only `cmd/kubernetic/ee.go` (`//go:build !oss`)
links it, through a port of the core's (`kube.Remote`), and `make test-oss`
(in CI) builds and tests without it and checks nothing else imports it.

- The backend proxies the Kubernetes API of each cluster, acting as the caller.
  Two modes, by `auth.mode`. `kubeconfig` is **local**: your own credentials,
  every kubeconfig context a cluster of its name, no hub and nothing
  installed (see the local store below), which
  config validation pins to a loopback address and the server guards against
  DNS rebinding and cross-origin requests. `oidc` (shared, in the hub cluster):
  users sign in with Google (`/api/auth/*`, a server-side session behind an
  HttpOnly cookie), and each request carries the user's own access token to
  the hub (the pod's API server, never with its ServiceAccount token) and to
  other clusters (`Cluster.spec.server`/`caData`). The status controller alone
  uses the ServiceAccount. Other IdPs, groups and a shared session store are
  designed in `docs/design/identity-providers.md`. A 401 `Unauthenticated`
  (no IDP session) sends the UI to sign in; a cluster's 401 `Unauthorized`
  never does.
- **In oidc mode the core reaches the hub alone; other clusters are `ee/`'s**
  (`backend/ee/remote`, the kube adapter's `Remote`): it reads where each is
  from its `Cluster` (as the caller, whose RBAC answers first) and reaches
  only as many as the allowance admits, the hub's own counted first, then the
  oldest registered (`remote.Order`), counted on the hub as the
  ServiceAccount (every `Cluster` counts, whoever asks), recounted every 10s.
  Without a license key that is the free allowance, 2. Past it a cluster
  answers 403 `ClusterLimitExceeded` (so fan-outs skip it, as one you can't
  read), its status says so (`reason`), and a kept client is asked again on
  every use. `GET /api/license` gives the count (`ClusterAllowance`: "1 of 2
  free clusters", on `/clusters/new` and `/welcome`), a 404 where nothing is
  limited (run locally). Run locally nothing is limited. Never put a limit,
  or a way past it, in the core: a limit in Apache code is removed by the
  first fork.
- **Run locally, the portal needs no config file.** Local mode's defaults are
  embedded (`backend/internal/config/application-default.yaml`, complete and
  valid by itself). An `application.yaml` where it runs is optional, and it
  or the file `$CONFIG_FILE` names (which must exist; the image sets it) is
  read on top: it sets only what differs. The defaults are local mode's
  alone: a config with `auth.mode: oidc` gets none of them and says
  everything itself (`config.Parse`). Never default a shared deployment's
  setting in code or from that file. `kubernetic github` has no
  defaults: its config is required.
- `serve` rereads its config (the file, and the secret file
  `$OIDC_CLIENT_SECRET_FILE` names) every 10s and applies a change in place
  (`server.apply`): everything is rebuilt and the handler swapped, sessions
  kept (`Sessions.Reconfigure`, which ends those `allowedDomains` no longer
  admits). The old handler's watch connections close then (4012, as WebKit hides 1012; its
  `Options.Lifetime` ends with its controllers), and the UI lists again and
  watches on the new one at once: a watch left on the old one hears nothing
  the new controllers find. An invalid config is logged and the running one kept. Only
  `server.address`, `metrics.address`, `auth.mode`, or `auth.oidc.sessionStore`
  and its key changing exits, for
  Kubernetes to restart it. So mount config and secrets as directories, never `subPath`, which
  Kubernetes doesn't update.
- Sessions are in memory, and a restart signs everyone out, unless
  `auth.oidc.sessionStore.secret` names a Secret of the portal's namespace
  (opt-in; `adapters/kube/sessionstore.go`, `app/sessionstore.go`). Each
  session is then a record there, sealed under a key derived from both its
  ID (only the browser's cookie has it) and `$OIDC_SESSION_KEY`(`_FILE`), so
  neither the Secret nor the key opens one without the cookie: never store a
  session ID, nor seal with the server's key alone. Memory serves requests
  and the Secret is written behind it: updates are conditional on the
  `resourceVersion`, a conflict retried with backoff, and what it still
  hasn't taken (a record, or the removal of an ended session, which is never
  read back meanwhile) stays owed and is offered again each minute. The
  Secret is pre-created so RBAC names it (`get`, `update`, that
  `resourceName`): the portal never creates or lists Secrets. Still one
  replica. See `docs/design/identity-providers.md`.
- When a kubeconfig credential plugin fails (an expired `gcloud` login), the
  cluster answers `401 LoginRequired` naming it, not 503. `ErrorState` and
  `PartialErrorBanner` then offer "Sign in", which calls
  `POST /api/clusters/{cluster}/login`: the backend runs the command
  `kubeconfig.logins` maps the plugin to (`gcloud auth login`, which signs in
  through the browser). Commands come from config only, never the request.
  The status controller's probe records it as the Cluster's
  `status.reason: LoginRequired`, and run locally (`LOCAL_MODE`: the desktop
  app, or `serve` in a browser) the UI reads that before its first screen
  (`StartupGate` in `app/startupCheck.tsx`, around `AppShell`): it waits for
  the first probes (12s at most), then asks to sign in to those clusters,
  the current context first, once per window or tab (sessionStorage), so the
  first page's widgets don't each fail and offer their own "Sign in". A
  login that expires later is signed in to where it fails. oidc mode has
  none: its controller never probes as the user.
  An OpenShift token `oc login` wrote has no plugin to renew it: a cluster
  reached with a token alone whose API server serves OpenShift's OAuth
  metadata (`/.well-known/oauth-authorization-server`, asked anonymously
  once) answers its 401 as `LoginRequired` too, and "Sign in" runs
  `oc login --web`'s flow in the backend (`kube/weblogin.go`: PKCE as
  `openshift-cli-client`, the callback on 127.0.0.1, the user's browser
  opened by `adapters/browser`), writing the new token into that user's own
  entry in the file it came from, under kubectl's `.lock`. Never shell out
  to `oc login`: it switches the current context and may add a context.
  Such a context's name holds `/` (`default/api-ocp:6443/alice`), so a
  link template that is a portal path (`/explore/{{metadata.name}}`)
  encodes each value as one segment (`renderLink` in `lib/template.ts`);
  never build a portal path from a raw name.
- Run locally, an object's actions, on its page and its rows alike
  (`ResourceActions`), offer "Port forward" (`kubectl
  port-forward`, `app/portforward.go`): to a pod, a Service, or a workload's
  selector, read from the object's shape (`lib/portForward.ts`), listening on
  127.0.0.1 only, as you, after checking `create` on `pods/portforward`. A
  Service's or a workload's moves to a ready pod once its own starts going,
  keeping its port. One that hears nothing for 30s reconnects, by the
  cluster's client by then (never the one it started with), and "Reconnect"
  has one that is down try at once. Forwards outlive a reload but end with
  the portal, never restored at start, and the top bar lists them while any
  runs. oidc mode answers 405: cluster mode is designed, not
  built (`docs/design/port-forwarding.md`): HTTP through an origin per
  forward, never the portal's own.
- Registering a cluster (`/welcome`, `/clusters/new`) runs as the user and
  records nothing until they save. `GET /api/setup/clusters` lists what the
  IDP reaches by name (the hub, and kubeconfig contexts; never a server no
  `Cluster` names). `GET /api/clusters/{cluster}/metrics/discovery` lists the
  Services that look like a Prometheus or Thanos Querier, each asked through
  `services/proxy` as the user, only when the user clicks "Find Prometheus".
  The pick goes to `Cluster.spec.metrics` (an entry of that list, a Service
  ref, queried through the API server's service proxy, never a URL with
  credentials of the hub's). On OpenShift, whose querier
  (`openshift-monitoring/thanos-querier`) takes a bearer token the service
  proxy drops, discovery offers its Route in place of that namespace's
  Services: the entry's `route` records its host
  and the router's CA, read as the registering user (those allowed to query
  may read neither), and `RouteGet` sends queries there with the user's own
  credentials (never the API server's client certificate or CA, no
  redirects). Whoever edits Clusters says where they go, as with
  `spec.server`; never take the host from a request. See
  `docs/design/metrics.md`.
- `serve` runs the IDP's controllers. So far one: cluster status, which
  probes each `Cluster` every `controllers.clusterStatus.interval` and writes
  `phase` (Ready, Degraded, Unreachable), version, node and pod counts,
  `lastHeartbeat` and `resourceTypes` (non-core types served, which Pages and
  widgets `require`), as the fake does. In kubeconfig mode it writes as you;
  in oidc mode as the IDP's ServiceAccount (RBAC: `clusters` get/list and
  `clusters/status` patch on the hub), reaching other clusters anonymously.
  Rendering AccessPolicies into RBAC is not built yet.
- The IDP's own metrics (`adapters/metrics`) are what its controllers last
  found, never what a user's request returned: so far
  `kubernetic_cluster_phase{cluster,phase}`, reported by the status
  controller each pass (`app.ClusterPhases`). They're served at `/metrics`
  on `metrics.address`, a listener apart from `server.address`: it needs no
  session, the route to users never exposes it, and in kubeconfig mode it
  is loopback too. The hub's Prometheus scrapes it through a ServiceMonitor
  in the IDP's namespace. "Clusters ready" draws its trend from it.
- GitHub is an aggregated API, not CRs: `kubernetic github` (its own
  Deployment and config, `backend/application.github.yaml`, behind an
  APIService) serves `repositories` and `pullrequests` in
  `github.portal.kubernetic.com`, each organization in a namespace. Nothing is
  stored, written or watched (the `github` Page's lists poll). It is apart
  from `serve` because it holds a GitHub token, which `serve` must not. The
  one answer it keeps (`app.GitHubCatalog`) is read in the background every
  `cache.ttl`, only while requests keep coming (`cache.idleAfter`); a
  request never waits on GitHub unless what is left is older than
  `cache.maxAge`. It is the same for every caller, so it is shared; RBAC on the
  namespace decides who gets it, by a SubjectAccessReview on every request.
  Never narrow it per caller in the server: split organizations or teams
  into namespaces instead. Requests come only from the API server (its
  front-proxy client certificate).
- The GitHub API server's own metrics (`metrics.GitHubHandler`, at
  `/metrics` on its `metrics.address`, off unless set) are GitHub's counts
  per repository, read with the rest and stored nowhere:
  `kubernetic_github_pull_requests_open{organization,repository}`,
  `…_merged_total` and `…_closed_total` (closed without merging), and
  `kubernetic_github_read_timestamp_seconds{organization}`. The
  totals are GitHub's since the repository was created, so they are counters
  a restart doesn't reset: never count merges in the server. Graph them as
  `max(increase(…[{{range.rate}}]))` (max: replicas count once), as a
  repository's Activity tab does. A scrape gets what was last read
  (`GitHubCatalog.Latest`), never waits on GitHub, and counts as a request,
  so reads don't go idle while Prometheus scrapes. They are opt-in because
  Prometheus isn't scoped by the organizations' namespaces: whoever may
  query it reads every repository's name and counts.
- **Run locally, there is no hub: a local store takes its place**
  (`adapters/localstore`). The portal's own objects are YAML files under
  `store.path` (`~/.kubernetic/store/<resource>/<name>.yaml`, a name no RFC 1123 one, as
  `oc login`'s contexts are, %-escaped: `fileName`), served as an
  API server would (resourceVersions, 409s, watches with a 410, built-ins on
  top) under the name `store.name` (`local`), which `/api/config` returns as
  `hub`. It is no Kubernetes cluster: it serves `portal.kubernetic.com` only,
  404s the rest, allows its owner everything, and `whoami` there is the OS
  user. So the UI never treats `HUB_CLUSTER` as a cluster to explore: types
  for a fan-out come from `useFleetDiscovery` (those of every cluster the
  pattern matches, so a type only some serve is known: OpenShift's Routes
  beside a k3d; the portal's own from `typesCluster(group)`), and the cluster to start
  from is `DEFAULT_CLUSTER` (`/api/config`'s `defaultCluster`: the
  kubeconfig's current context; in oidc mode, the hub). Every kubeconfig
  context is a `Cluster` with no file (the store's defaults): saving one
  writes its file, deleting that brings the context's back. A Cluster's
  file is served only while its context is there (`OnlyWithDefaults`): one
  whose context is gone is no cluster, its file kept (shelved) for when the
  context is back, and no Cluster is created that no context has. The kubeconfig
  is read again every 2s (`Clusters.Follow`) and a change applies in place
  once two reads agree (kubectl rewrites it in place): contexts added and
  removed come and go as watched changes (`Store.SetDefaults`), an edited
  one is reached anew, the rest keep their clients. Reached anew (an edit,
  or a sign-in), its old client is retired: its watches end and resume on
  what reaches it now (`watchOne` asks `Client` on every resume, never
  keeping the one it started with), and the status controller probes at
  once (`app.Changes`). The UI fetches again every cached query of a
  cluster whose phase changes (`ClusterChanges` in `app/clusterChanges.tsx`,
  fan-outs matching it too): a fan-out's error for a cluster is never
  watched away. And a list whose last fetch failed shows that error, never
  the partial errors of the answer it kept. Status is never
  in a file: the status controller, in the same process, probes every one
  and the store keeps what it found in memory, watched like any change.
  `store.hubs` names contexts that are the hub of a shared deployment: their
  Pages, Views, Forms, Profiles and Themes are the store's
  defaults too (`Clusters.FollowHubs`, read as you every 30s), so saving one
  writes a file in its place and the hub is never written. A hub that fails
  keeps what was last read of it.
  Files are read at start and again every 2s (`Store.Follow`): one edited,
  added or removed elsewhere (by hand, another process on the store) is
  served and watched as any change, what the store wrote itself told apart
  by the file's stat; one it can't read is logged once and its object kept.
  Nothing validates them against the CRD schemas.
  `LOCAL_MODE` is the UI's switch: the sidebar's "Local" entry, "in the local
  store" for "on the hub" (`onTheHub()`), no "Add cluster".
- **The desktop app answers only its own window.** Loopback and
  `localOnly`'s Host and Origin checks keep out other machines and other
  sites, not other processes (another OS user's). So the desktop app makes a
  token each run (`httpadapter.NewLocalToken`) and opens a link carrying it
  (`/?token=`, `LocalLink`), and the browser trades it for an HttpOnly,
  SameSite=Strict cookie named after the port (`localToken`): every request
  needs it. The CLI's `serve` has none unless `--token` (opt-in, to try it:
  it prints the link to the terminal; under `make dev` open it on :5173, whose proxy passes
  it on, always keeping the Host, never Vite's string shorthand). Never put
  the token in a flag's value, the environment, or the log (the desktop
  app's is a file): what is logged names the plain URL. See
  `docs/design/access-model.md#run-locally`.
- **The desktop app is the same binary built with `-tags desktop`**
  (`make desktop`, CGO; `cmd/kubernetic/desktop.go`, Wails v3), whose
  default command is then `desktop`, and which has no `serve`, `install` or
  `github` (`serverCommands`): the app is the Desktop edition only, never a
  way to run the Portal edition. It runs `serve`'s `runServer` on
  `127.0.0.1:18080` (fixed: the UI remembers per origin; a free port when
  taken) with the token in memory, and a window opens its link. Nothing of
  Wails' runs in the page (no asset server, no bindings, no runtime). On
  macOS the window has no title bar, only the traffic lights: the UI draws
  the window's top (`WindowBar`, from `NavHistoryRoot`), where its user agent
  says `KuberneticDesktop` (`lib/desktopWindow.ts`), and the page starts
  under it (`--window-bar`, which `--screen-svh` and the like leave out: what
  sticks to the top sticks at `top-(--window-bar)`). Its free space moves
  the window, by the message Wails' runtime would post (`wails:drag`). Its
  webview opens no tabs or windows (`window.open` does nothing there): a link
  elsewhere (`target="_blank"`, a port forward) goes to the user's browser,
  by a message the app takes from its own page only, http(s) only
  (`openInBrowser`, `openLinksInBrowser` in `lib/desktopWindow.ts`;
  `kubernetic:open:` in `desktop.go`): open one through `openInBrowser`,
  never `window.open`. What scrolls in the page (a table) doesn't bounce
  past its end, as in a browser, by WebKit's feature switch
  (`stopRubberBanding`, `rubberband_darwin.go`). The document itself
  bounces under the keyboard whatever any switch or `overscroll-behavior`
  says, so it never scrolls: the page scrolls in the card's box, as in a
  browser (below). Nothing `fixed` goes inside it: WebKit cuts it to the
  box. The bar
  holds the sidebar's button (on a screen with a sidebar), back and forward and the tabs, as Linear's: each a screen with a
  history of its own (`useTabs`; back and forward walk the tab's, through
  `TAB_NAV` in the location's state), ⌘T, ⌘W (the native menu leaves it to
  the page; ⇧⌘W closes the window), ⇧⌘T (closed tabs stack up, history
  and place kept, for this window only), ⌘1–9 (⌘ held shows each tab's
  digit in place of its icon until it is let go), ⌃Tab, dragged to move
  (dnd-kit, the others making room), a link ⌘-clicked or
  middle-clicked opens one; its menus name each key
  (`ContextMenuShortcut`). A screen names its tab through `useNavTitle`.
  Remembered per browser and window (`lib/tabs.ts`), the window opening on the
  one in front. A tab dragged off the bar gets a window of its own, or joins
  the one whose bar it is dropped on, its history along; the tab's menu does
  both ("Merge all windows"). The app's only tab goes nowhere: dragged, it
  moves the window (`isLoneTab`). A page sees only its own window, so the app
  (`desktop_tabs.go`) finds what is under the pointer, opens and closes
  windows and passes the tabs (`kubernetic:tabs:` messages, numbered: Wails
  hands them over concurrently). A tab leaves its window before it is handed
  over, so unsaved changes ask first. Windows closed while others stay are
  forgotten; the app always starts with one (`main`), which takes in the tabs
  of all those open at quitting (`gatherWindows`): never open several at start.
  It alone tells what is told once a start (`isMainWindow`).
  What the menu asks goes to the window in front (`desktopWindows.front`).
  A browser has its own tabs: none
  there. Started from Finder, it takes PATH and what else
  it lacks from the login shell (`shellenv.go`), for credential plugins; a
  second launch focuses the first. The CLI builds stay `CGO_ENABLED=0`.
  It replaces Kubernetic.app 4.x (Electron) in place: the bundle's name
  (`Kubernetic.app`) and ID (`com.kubernetic.desktop`) are that app's, and it
  is signed by its Apple team (`W97SF6G9ZU`): never change them. Versions go
  on from it: one `v*` tag versions everything (image, CLI, app, demo
  package), and the first is v5.0.0.
  On macOS its icon is `desktop/darwin/Kubernetic.icon`, an Icon Composer
  file (the mark's three cards as layers on a dark gradient; open it in Icon
  Composer to change it), which `make mac-icon` compiles with Xcode 26's
  actool into `Assets.car` (macOS 26 draws it natively; an icon it doesn't
  recognise is shrunk onto a gray plate) and `Kubernetic.icns` for older
  macOS. Windows uses `desktop/windows/icon.ico`, whose tile fills the square
  as Windows icons do, with a bigger mark at 32px and down (`make
  windows-icon` packs it from `desktop/windows/icon.svg` and
  `icon-small.svg`). Linux and a Mac without Xcode 26 use `desktop/icon.png`
  (1024px, inset on Apple's grid), rendered from `desktop/icon.svg`
  (`rsvg-convert -w 1024 -h 1024 desktop/icon.svg -o desktop/icon.png`).
  `make desktop-release` builds it universal, signs it (Developer ID,
  hardened runtime, no entitlements) and notarizes a `.dmg`
  (`desktop/darwin/release.sh`; credentials in `desktop/darwin/RELEASING.md`).
  `make desktop-windows` cross-compiles the Windows app from any OS, no CGO
  (`bin/Kubernetic-windows-amd64.exe`, unsigned; `make
  desktop-windows-release` signs it with Azure Artifact Signing through
  jsign, from the Mac too: `desktop/windows/sign.sh`, set up in
  `desktop/windows/RELEASING.md`; WebView2
  must be on the machine, as it is on current Windows). Its window is
  frameless (`frameless`, `desktop_windows.go`; the shadow and Windows 11's
  corners kept) and has no menu: the page draws its top as on macOS
  (`drawsWindowBar`: `WindowBar`, tabs, `scrollInBox`), Ctrl for ⌘
  (`modHeld`, `MOD_KEY` in `lib/platform.ts`), with the window's buttons
  at its right (`WindowControls`, by `kubernetic:window:` messages to
  `windowCommand`; a double-click maximises, which Wails leaves to the
  page there) and resizes it from its edges (`resizeFromEdges`, by
  `wails:resize:`, not while maximised). Links elsewhere go to the user's
  browser (`inDesktopApp`, through `chrome.webview`). On Windows (the app and `serve` alike) a WSL
  distro's kubeconfig is read too (`kubeconfig.wsl`, on by default: the
  default distro; `adapters/wsl`): its login shell, asked once through
  `wsl.exe`, says `$KUBECONFIG` (else `~/.kube/config`) and `PATH`, the files
  are read through `\\wsl.localhost\<distro>` after Windows' own, which wins a
  name both have (Docker Desktop's), and their Linux file paths are opened
  there. A user of WSL's runs its credential plugin in the distro
  (`kubeconfigLoader.forClient`): client-go runs `kubernetic wsl-exec`, which
  runs `wsl.exe` with no console window (a console program run by the app
  would open one), the plugin's environment passed by `WSLENV`; its "Sign
  in" runs there too. A `kubeconfig.path` in the distro is the one file
  read. `make desktop-linux` builds the Linux app
  (`bin/Kubernetic-linux-<arch>`): CGO against GTK 4 and
  WebKitGTK 6.0, so natively on Linux, else in Docker
  (`desktop/linux/Dockerfile`, Ubuntu 26.04 as Renovate brings it: it runs
  where that glibc (2.43), GTK 4 and WebKitGTK 6.0 are; older distributions
  only once a user asks). It keeps its title bar and has no
  menu, the page as in a browser (no `WindowBar` or tabs), links to the browser through WebKitGTK's `external` handler, which Wails
  can't mark with a user agent there), its window carrying the icon
  (`desktop_linux.go`) and its GTK app ID the bundle's.
- **The portal says when a newer version is out** (`app.Updates`,
  `adapters/releases`): at start and once a day it reads
  `www.kubernetic.com/desktop/latest.json` (`backend/latest`), sending only
  its version, edition (`desktop` run locally, `portal` in oidc mode) and
  platform as query parameters: never an identifier, nothing of the user or
  their clusters. `updates.check` turns it on, a default run locally only (a
  shared deployment says `true` itself), and a reload turns it on or off in
  place. At most once a day however often it starts: run locally, the
  last check that answered is kept (`releases.CheckFile`,
  `~/.kubernetic/update-check.json`: when, and what it said) and a start
  within a day of it reuses its answer, so the day's checks count the
  installs alive with no identifier; in a cluster, in memory. Never add an
  install ID or fingerprint to count them. Only a release checks: a build from source (`git describe` between
  tags, `dev`) asks nothing. A failed check (offline, the Worker past its
  daily limit) keeps what the last one found and is logged, never shown.
  Run locally, the user can ask for a check (`POST /api/updates/check`: the
  macOS app's Kubernetic > Check for Updates…, which opens About, and About's
  button): at once, even with `updates.check` off, and its failure is shown.
  `GET /api/updates` says what it found; the desktop app alone
  (`serveOptions.app`) gets its platform's download, a Release's own asset
  only. The UI (`UpdateNotice`) shows it in the sidebar's foot (closed per
  browser and version), the user menu and About, in oidc mode to Studio
  users only (`useToldOfUpdates`: they upgrade it; nobody else is told): Download in the app, else the release notes and,
  in oidc mode, the docs' upgrade steps. The desktop app
  installs it itself (`adapters/selfupdate`, not Sparkle): `POST
  /api/updates/install`, on macOS, downloads the `.dmg`, checks its SHA-256, copies the
  app beside the running one, and only once that copy is signed as ours
  (`requirement`, written in the code: bundle ID, team, Developer ID), is the
  version announced and runs on this macOS, swaps the two by one rename,
  quits and reopens; `GET /api/updates` says how far it has got. Never swap
  before the checks, nor take the requirement from the running app or the
  feed. Where the app can't be replaced (the disk image, a folder not
  writable; `Installable` false), Download opens
  the browser. On Windows and Linux the app is one file
  (`selfupdate/install_exe.go`), swapped the same way beside itself, keeping
  its path and name (shortcuts, and WebView2's data, go by them): its
  checksum, on Windows its Authenticode signature by our organization
  (`publisher`, as WinVerifyTrust found it; Linux has none), then a run of
  its `version`, which also proves it starts there. The old app starts the
  new one as `after-update <pid> <folder>`, which waits for it to end: every
  later version must go on answering that. Where a package manager installed
  it (`ManagedError`, `managedBy`), the notice says to update it there, with no
  download. That is found out in the background (`Updates.FindInstaller`;
  `undecided` until then), never at startup: it asks the system's package
  managers. Kubernetic 4.x's updater opens the app it installed by
  `Contents/Frameworks/Squirrel.framework/Resources/ShipIt`: `make desktop`
  links it to the app's binary, which answers to that name (`ShipIt`),
  first giving the app to the user when 4.x installed it as root (it asks
  for an administrator's password), or it could never replace itself; keep
  the link while 4.x's feed may lead to v5.
- **"What's new" is told after upgrading, never before** (`WhatsNewDialog`).
  The UI bundles `CHANGELOG.md` (`lib/changelog.ts`, `?raw`; "Unreleased"
  left out), so a version holds every version's notes up to its own and
  asks the network for none. The first start on a newer release than this
  browser last ran (`lib/whatsNew.ts`, per browser) opens it once, with
  every version since, a skipped one too, the rest behind "Show earlier
  versions" in the same scroll; the user menu and About open it again. No
  record (a fresh install) tells nothing, nor a build that is no release,
  nor the demo mounted elsewhere. Everyone is told, in both editions: it is
  what changed for them, not a call to upgrade.
- **Built-ins need no install.** Every seed Page, View, Form,
  Profile and Theme is embedded in the binary and served on the hub under
  whatever the hub holds (`app.BuiltIns`): a hub object of the same name
  replaces one (`$builtIn: customized`, else `original`), changing an original
  creates that copy, deleting it resets to the original, originals can't be
  deleted. Built-ins fill 404s only, never 403s. With no AccessPolicies on the
  hub, `whoami` is `unconfigured`: nothing hidden, RBAC alone answers. See
  `docs/design/built-ins.md`.
- **Every build carries its license notices** (`backend/notices`): MIT,
  BSD and Apache ask for them in every copy distributed. `make notices` (run
  by `build`, `dist`, every `desktop*` and the Dockerfile, after `ui`) lists
  the Go modules of every build of `cmd/kubernetic` (CLI and desktop app, each
  OS: `go list -deps`), reads their license and notice files, names each
  license (`licensecheck`), and adds what the UI bundles (`ui/vite.notices.ts`:
  each chunk's modules, each asset's source, the app's CSS `@import`s, which
  Tailwind inlines), into `notices/dist/notices.json.gz`, which the binary
  embeds, and `bin/THIRD_PARTY_NOTICES`. License files are read at a
  module's root and in every folder down to a package it links (vendored
  code under its own license). A dependency ships only under a permissive
  license (`allowed` in `notices/gen`, `ALLOWED` in `vite.notices.ts`, kept in
  step), which sits with ee/'s proprietary license too: no license found, one
  not allowed (GPL, LGPL, AGPL, MPL, EPL…), or a license file less than 75%
  a known license fails the build until it is reviewed (`reviewed`, saying
  why). Never widen the list to get a build through. `kubernetic licenses` prints
  them, `GET /api/licenses` serves them, and the user menu's "About
  Kubernetic" (`AboutDialog`; on macOS the app menu's too, by the
  `kubernetic:about` event) lists them. LICENSE, NOTICE, ee/LICENSE and
  THIRD_PARTY_NOTICES also go beside the binary: on a release (ee's as
  `LICENSE-EE`), in the .app's Resources, the image's `/licenses`, and the
  demo package (`dist/THIRD_PARTY_NOTICES`). No license agreement at start:
  Apache-2.0 asks for no acceptance.
- **The Portal edition installs by its Helm chart** (`charts/kubernetic`),
  versioned with the app: `make chart` sets both versions from the tag, and
  CI pushes it to `oci://ghcr.io/kubernetichq/charts` on `v*` tags, after the
  image. Its `config` value is `application.yaml` as is: a new setting a
  shared deployment must say goes in its `values.yaml` too
  (`backend/manifests/chart_test.go` parses it). It never installs the CRDs
  or AccessPolicies, nor runs anything privileged in the cluster (a hook
  Job): whoever installs reviews `backend/manifests/crds/` and applies it as
  themselves. `rbac.create: false` leaves out its one cluster-scoped
  template, so a namespace admin can install the rest: keep it so.
- `kubernetic install` applies the CRDs (`backend/manifests/crds/`) and
  creates the seed AccessPolicies, making the installer a `platform-admins`
  subject. It doesn't register the hub: while the hub serves Clusters but
  holds none, the UI sends everyone to `/welcome` (`app/onboarding.tsx`),
  where an admin creates the hub's `Cluster` as themselves (oidc mode only:
  run locally, every context is a `Cluster` already). `install` is for the
  hub of a shared deployment, the one use of `hub.name` and
  `kubeconfig.context` in kubeconfig mode. Existing seed
  resources are upgraded unless edited since install (their `generation` moved past the
  `portal.kubernetic.com/installed-generation` annotation); `--replace` overwrites
  those too. It removes the copies of built-ins older installs left that nobody
  edited. The seed lives in `ui/src/seed/` (real,
  not the fake's: the fake runs on it too) and is copied at build time
  (`make seed`, which `serve` needs too), renaming the fake's hub
  `mgmt-eu-west` to `hub.name`. Keep the CRD YAML
  in step with `IDP_CRDS` in `ui/src/api/fake/seed/crds.ts`.
- The UI picks its backend at startup (`setBackend` in `ui/src/api/client.ts`):
  HTTP (`ui/src/api/http.ts`) by default, the fake in Storybook and in
  `--mode demo`. Keep the fake out of the standalone bundle: only `App.tsx`,
  Storybook, the demo branch of `main.tsx` and `embed.tsx` may import `api/fake`.
- The demo also ships as a package, `@kubernetichq/kubernetic-demo`
  (`ui/src/embed.tsx`, built by `make embed` from `ui/vite.embed.config.ts`,
  published to GitHub Packages on `v*` tags): `mount(box)` runs the app in a box
  on another page (the landing page), no iframe, with its own React and a
  stylesheet scoped to the box at build time. So the app never assumes it owns
  the page: what's page-wide goes through `lib/frame.ts`. Keys through
  `onWindowKey`, never `window.addEventListener("keydown")`; the `dark` class
  and theme variables on `themeRoot()`, never `document.documentElement`;
  Radix portals get `container={portalContainer()}`; sizes by the screen use
  `--screen-vh`/`-svh`/`-dvh`/`-vw` (`h-(--screen-svh)`), `screenHeight()`,
  `pageTop()` and `widthFromRight()`, never `vh`, `vw`, `window.innerHeight`
  or raw `clientX` (the box may be zoomed: `mount`'s `zoom`, so the app's
  pixels aren't the page's); the document's title and URL are left alone when
  `embedded()`. Mounted, the demo keeps the page where it is: the wheel is the
  page's until the box is clicked, dialogs don't lock the page's scroll,
  `focus`/`scrollIntoView` inside the box scroll only the box, and neither do
  the keys that scroll. Never scroll the window from app code, nor let a
  library do it (CodeMirror's `scrollIntoView` does: `YamlEditor` scrolls its
  own scroller).
  `ui/embed/example/` is a hostile page to try it on.
- `HUB_CLUSTER` comes from `GET /api/config` after modules load: read it at
  call time, never in module-level constants (hence the getters on
  `IDP_TYPES`), and never use the literal `mgmt-eu-west` outside the fake.

- **Everything is a Kubernetes resource.** The IDP's own screens, list views,
  actions, forms and permissions are CRs in `portal.kubernetic.com/v1alpha1`
  (`Page`, `View`, `Form`, `AccessPolicy`, `Profile`, `Cluster`, `Theme`) on the hub
  cluster. Do not hard-code per-resource-type UI; extend the CRDs instead.
- The sidebar is a `Profile` (sections of Pages) assigned by IdP group subjects,
  falling back to the `default: true` one; Pages carry no navigation
  (a Page's `category` is what it is about, for ⌘K alone, never its section);
  it arranges, never grants. See `docs/design/navigation-profiles.md`.
  Each user arranges their own on top (`SidebarNav`, `lib/sidebarLayout.ts`):
  entries dragged within and across sections, hidden or added from the
  sidebar's right-click menu, and sections dragged by their title, added
  (named in place), renamed or removed, remembered per browser
  by user and Profile, never written to the hub. The menu's "Lock sidebar"
  turns all of that off until unlocked. The Profile itself is
  changed through its form: the menu's "Edit profile…" opens it for those
  RBAC allows. Don't write a user's arrangement into a Profile, nor keep it
  server-side.
- Any screen is starred from the top bar, beside its title (`PageHeader`,
  `app/favorites.tsx`): an outline that fills on hover, filled while starred.
  It becomes an entry of the user's sidebar in a "Favorites" section, first,
  which isn't shown while empty, and is dragged to other sections and hidden
  like any entry, kept in the same arrangement. A Page is one by its name;
  any other screen by its path (`lib/favorites.ts`, named by the layout's
  `links`), which leaves out the cluster of an explorer (`/explore/:cluster`)
  and the namespace, and a list's parameters: the scope fills them in when it is
  followed. An object's path stays whole. A screen the sidebar has in another
  section, or among Explore's clusters, has no star: never list one twice.
  Nor has any while the sidebar is locked or has no Profile.
- No edit can lock admins out because every built-in can be reset: a broken
  customization of the Studio or Profiles page is deleted and the original is
  back. Don't reintroduce immutable objects; ship new screens as built-ins.
- Cluster and namespace are global: the top bar's scope (`ui/src/app/scope.tsx`,
  keys C and N), remembered per browser. In the desktop app each tab has its
  own (`TabScope`, kept with the tab in `navHistory.tsx`): a pick changes the
  tab on screen alone, a new tab starts on the scope of the one it was opened
  from, and it goes along to another window and through a restart. It is read
  off the tab the location belongs to (`tabOf`), so a screen never renders on
  another tab's; the screen is each tab's own too (`TabOutlet`). Tabs of one
  title show what their scopes differ in. Where a picker's list is long, those
  picked last come first in it (`lib/recentPicks.ts`, per browser, shared by
  tabs and windows), without what is picked now. Pages read `{{scope.cluster}}` and
  `{{scope.namespace ?? ''}}`; don't add cluster or namespace filter widgets.
  The namespace may be several, written `a|b` (`lib/names.ts`; ⌘-click or
  a row's box adds one in the picker), and a name nobody may list can be
  typed. A list's query passes it as it is: `useResourceList(s)` fan out
  over it, a list and watch per namespace, merged; PromQL matches it with
  `namespace=~"{{scope.namespace ?? '.+'}}"` and a `where` with `in`. What
  makes one object takes `singleNamespace`, never the set.
  Screens whose URL names a cluster (object, explorer) pin it with
  `useScreenScope`, and a pick navigates; following a link never changes
  the scope. A type's list is the scope's, as a Page is: a link's
  `?cluster=`/`?namespace=` pin it until a pick, which goes to the scope
  and leaves the URL bare, never writing the pick into it. An object's screen sets `locked`: the pickers say where it is
  (grayed out, no list, C and N do nothing; no lock icon: the bar stays lean).
  A picker the screen doesn't use (`uses`, read off a Page's templates) is
  inert the same way: never dim one and leave it opening.
- A type's list is `/r/<group>/<version>/<resource>`, a link to one of a
  cluster or namespace adding `?cluster=&namespace=` (`paths.list`): the
  scope's when left out, the cluster never a segment (the former `/r/<cluster>/…` redirects). Its
  trail is the type alone: its singular Kind with its apiVersion beside it,
  no Explore and no cluster (the pickers say them). An object's trail reads:
  the compass (`EXPLORE_ICON`), Explore, the cluster, then its type by its
  singular Kind (never its plural resource or key), then the object. The
  namespace is never a crumb: the picker says it.
- Every object's screen has a Topology tab, right after Overview (cluster-scoped
  ones too; not the portal's own types, unless their view declares a
  `topology`: a Cluster's) (`TOPOLOGY_TAB` in
  `ResourceDetail`, the `tree` widget's `owners` mode,
  `OwnershipTopology.tsx`): what manages it, one level up, with only it
  beneath (never its siblings), and all it manages in turn, the object
  marked and in view. A type whose view says `skipped` (a ReplicaSet,
  which says little by itself) isn't drawn between its owner and what it
  manages: a Deployment's pods are right beneath it, and a pod's topology
  starts at its Deployment; one with no owner is drawn, and so is it on its
  own topology. A parent whose view says `passthrough` (a Knative
  Configuration) is drawn and brings its own parent too. Objects a view's
  `history` matches (a Knative Revision no route sends to) stack behind their active sibling of the same kind, a layered
  card a `+` beneath unfolds (`ResourceGraph`'s `history`), never hiding the
  object or the path to it. Siblings of a kind are by name unless its view's
  `order` says otherwise (Jobs: the running ones, then the newest). Those its
  `finished` matches (completed Jobs, never failed ones) stack too, but
  together, behind the first of them and in its place: never behind a
  sibling still running, which they didn't give way to. A stack unfolded
  stays so as another object comes to its front.
  What relates a type to others is its View's `topology`, never
  code: `pods` (the selector of the pods it runs: Pods are listed by these
  alone, since nothing selects by owner and a namespace can hold thousands;
  a selected list is its own cache entry and watch, so one an object above
  already covers adds none, and from `MERGE_SELECTORS_AT` in a namespace
  its pods are listed once, as its Pods screen does, sharing that list),
  `selects` (pods it sends to without managing them: a Service's, beneath
  it on dashed edges, on its own topology only, so never drawn twice),
  `sendsTo` (what its rules name as backends: an HTTPRoute's Services, a
  Knative Trigger's one subscriber, by `group` or `apiVersion`,
  labelled with the paths, each with what it selects beneath; one that
  isn't there says "Not found"; dashed edges are traffic, flowing from the
  sender, still where motion is reduced; read the other way too: on a
  Service's own topology what names it as a backend, in its namespace, is
  beside what manages it, `ResourceGraph`'s `senders`),
  `scales` (a path to the workload it scales without managing it: a
  ScaledObject's, beneath it on a dashed edge that stays still, with what
  that runs, on its own topology only),
  `resources`/`entries` (what it lists as managed: Flux's inventory; or the one
  a reference names, a Machine's `spec.infrastructureRef`, whose type depends
  on the provider) and
  `labels` (what names it on what it applies, its parent where no
  `ownerReference` is: Flux's Kustomizations and HelmReleases), or
  `annotation` (the same by an annotation, read by a pattern: Argo CD's
  tracking id; its parent may be in another cluster, and is read by name,
  never found by listing) and
  `children` (the custom resources of its own beneath it, which nothing lists
  otherwise: by their owner, a Certificate's CertificateRequests, or `by` the
  field of theirs that names it, a Velero Schedule's Backups, which is then
  their parent too; the nearest wins, a Postgres backup's schedule before its
  cluster. `newest` shows the newest five of what replaces what came before,
  the older stacked behind; `holds` is what it keeps without managing, a
  storage location's backups; `named` is the other way round, the path in the
  parent to the name of the one it names, a Subscription's
  `status.installedCSV`, whose own topology finds the parent by listing its
  type in the namespace). A type whose controller makes other custom
  resources names them there, or its topology says it manages nothing; check
  in the controller's source what links them. Only its
  own namespace, where it applies what it labels and where what it lists is
  are listed (`DEFAULT_OWNED_TYPES`, matched by `ownerReferences` in the
  browser); elsewhere what it lists shows as listed. What applies by `labels` and lists nothing (a HelmRelease its
  helm-controller wrote no inventory for) also has
  `DEFAULT_LABELED_TYPES` listed by those labels (RBAC, CRDs, webhooks,
  Secrets: cluster-scoped ones cluster-wide), so both directions find the same
  objects. So a type that runs pods or applies objects says so in its view,
  and a CR an operator reconciles (an Alertmanager) needs nothing more.
  Never narrow by a guessed label: it drops children. So what an object
  manages is its Topology, never a second tree tab; a view's tab of id
  `topology` replaces it, in its place whatever its `placement`; don't add
  per-type topology tabs. A node switches to its object on that tab
  (`?tab=topology`), the node kept where it was clicked (`TopologyMove` in
  the navigation's state, `ResourceGraph`'s `anchor`): the hierarchy is
  walked a level at a time through the parent's node, never opened in the
  details panel, and never drawn whole.
  A Namespace's view says `contains: "{{object.metadata.name}}"`: beneath
  it, on dashed edges that stay still (`relation: contains`: it holds them,
  manages none) is everything there that nothing there manages, each with all it
  manages in turn, listed for every namespaced type the cluster serves
  (CRDs too: a Pooler, a Certificate, an ExternalSecret) but
  `NAMESPACE_SKIPPED` (Events, Leases, ControllerRevisions…; Secrets are
  in, by their metadata alone, as everywhere), its
  pods whole, as its Pods screen lists them; a type the user may not list
  is left out quietly, never a "may be incomplete". What is managed from another namespace (by a
  Kustomization in `flux-system`), or by what applied the namespace itself
  (drawn above it, showing only it), is beneath it too, and what its objects
  reach in another namespace shows as listed, never listed there: that
  namespace is its own Topology.
  A Node's view says `hosts` (a `where` on every pod in its cluster:
  `spec.nodeName` is its name), its pods beneath it the same way; a portal
  Cluster's says `nodesIn: "{{object.metadata.name}}"`, that cluster's
  Nodes beneath it, each opening there. There is no Related tab: what an
  object relates to is its Topology, and lists of it go on its view's
  `overview` (under Summary: a Node's pods, a Cluster's Nodes and
  Namespaces). An object's conditions are on its Metadata tab, over its labels:
  one that says why it doesn't work goes on its view's `summary` or `overview`
  (a Pod's "Not scheduled", a Deployment's and a Node's
  "Problems"), there only while it is so.
  What an object lists may live in another cluster, which its topology's
  `cluster` names (an Argo CD application's destination: `clusterAt`): all
  beneath it is read there. Crossplane composites declare
  `resources: spec.crossplane.resourceRefs`.
- An object's header is the same on its screen and in the details panel
  (`ResourceDetail`): the type's icon, its Kind over its name, the status and
  the actions. Where it is never takes a line of the header: the icon's
  tooltip says the cluster, Kind, apiVersion and namespace, and on a screen
  the scope says the cluster and namespace too.
- An object opened from a list steps through its rows with ↑/↓ (`RowSteps`,
  `useArrowSteps`): under a Page, the rows its table showed (`rememberRows`);
  at `/r/...`, those its type's list screen showed (`lib/listRows.ts`), else
  its namespace's as listed. A new screen of one object gets the same.
- The only coded screens are generic (page renderer, any-type list/detail, form
  runner, cluster explorer, Studio). New screens are Page CRs in
  the seed.
- **An integration is one file**,
  `ui/src/seed/integrations/<category>/<name>.yaml`: the Pages, Views and Forms
  it adds, together. The category (`autoscaling`, `data`, `delivery`,
  `networking`, `observability`, `platform`, `security`, `storage`) only sorts the files. Every YAML file under the seed is
  read (the fake's glob, `make seed`, `manifests.Load`), so a new one is listed
  nowhere, and built-ins are in order of name, whatever file they are in. The
  seed's `pages.yaml`, `views.yaml` and `forms.yaml` hold only what is about
  Kubernetes' own types and the portal's (`TestIntegrationsApart`). A role's
  sidebar and what it may see stay in `profiles.yaml` and
  `access-policies.yaml`, whose entries' order means something.
- The Studio edits Pages (`/studio/<page>`, `PageBuilder`), Views
  (`/studio/views/<view>`, `ViewBuilder`) and Forms (`/studio/forms/<form>`,
  `FormBuilder`: its fields, what it creates, and `FormRunner`'s `preview`
  as the canvas) alike: Design, Preview and YAML,
  saving and resetting built-ins through `useStudioSave`. An object is
  created the way it is edited: a new Page, View or Form in the same builder
  (`/studio/new/page`, `/studio/new/view`, `/studio/new/form`,
  `blankPage`/`blankView`/`blankForm`, named there, Save creates it), so
  every "New" for them leads there
  (`CreateResourceButton`; the sidebar's "Add page" menu, which adds the Page
  where it was asked; a list with no View offers "Create view"), never a YAML
  dialog; a Profile through its Form. One of the hub's own
  is deleted from its builder or its Studio table's row. A View is
  designed in place, as a Page is (`ViewCanvas`): its list's columns over
  live rows and an object's header, tabs, summary fields and widgets, each
  picked on the canvas for the inspector, dragged to reorder (a tab dropped
  on Overview changes sides), × to remove, + to add; the type's own columns
  are picked to customize. Never go back to forms listing every part. A view previews
  on the real list and object screens with a live object of its type in
  scope: under `DraftViewContext` every `useViews` reads the draft
  in place of the saved view, so read views only through it.
- A Form with `steps` asks its fields a step at a time (`lib/formSteps.ts`,
  each field's `step` naming one; one naming none is in the first): Next
  (and Enter) checks the step's fields before the next opens, a step further
  on opens from the stepper only once those before it are right, and the
  last creates; submitting opens the first step with something wrong.
  Editing, every step saves. The YAML beside it is the whole form's
  throughout. A list of plain values inside a list's item (a requirement's
  `values`) is a `list` with `path: values[*]` and one field. Split a long
  form into steps rather than adding a wizard screen; the seed's
  `postgres-cluster` is the example.
  A part of a manifest that only some fields fill (a `secretRef`) has a
  `$when` of its own, as a manifest has: `$when: "{{values.secret ?? ''}}"`.
- **What is typed to be sealed never leaves the browser.** A form's `sealed`
  field (a SealedSecret's keys) is encrypted there as it is typed
  (`lib/seal.ts`, WebCrypto, as `kubeseal` does it; `useSealing`), with the
  certificate `GET /api/clusters/{cluster}/sealing/controllers` reads from the
  controller as the user, or one pasted. `useSealing` gives the form its values
  with ciphertext in the field's place, and everything made of them (the YAML,
  manifests, options, the cluster) reads those alone (`rendered`, never
  `values`): keep it so, and never send a value to the backend to be sealed,
  nor keep one in the query cache. The label it is sealed under comes from the
  form's own rendered SealedSecret, so it always is where the object goes.
  Where several Services look like a controller's, the user picks: anyone who
  may create a Service can label it so.
- An action's `when` may compare two of the object's own fields (a `value` that
  is a template), and so may a column's `cases` say one. A `related` object only
  its name can tell (a Rollout's stable ReplicaSet, by its hash) is `named`, a
  template. A `detail` widget whose rows are steps says which is reached
  (`current`), and each row reads `$progress` (Done, Current, Next), and the
  object it is of as `$object` (a step's weight is of the traffic only where the
  Rollout has a router, else of the pods). With no `rows`, its fields may be
  `hideWhenEmpty`, and the card with them: how one card says what each of many
  kinds of a thing has (a Rollout's routers). A `ref` may be a name alone, of
  the `refType`, whose `namespace` is a path where that is written apart.
- Of two Forms for one type (a Rollout's canary and blue-green), one has the
  `target`, for "New …", and each `edits` those it can say (a `where`); an
  object none can is edited as YAML.
- A Form is offered (⌘K, Self-service) only while some cluster serves its
  `target` (`formRequires`, `useAvailableForms`); one with no `target` says what
  it needs in `requires`. The Studio lists them all.
- ⌘K goes places (pages, forms, clusters, types) and ⌘/ finds objects by name
  (`ObjectSearch`), in the scope picked (`useScope`), never the one the
  screen pins: an object's page doesn't narrow it. An × on either widens that
  search alone, never the scope. Keep objects out of ⌘K, where they would bury
  the pages: the bar at the foot of each leads to the other, what was typed
  going along. Which types ⌘/ finds is their Views' `search` (`order`), never
  code. Each is listed, by its metadata, as it opens, so none of very many
  objects: Pods are searched in their own list.
- Self-service is a `cards` widget over the Forms (`search`, `groupBy` the
  form's `category`, `order`): a new form needs only its `category`, one there
  already where it fits. What leads the page is the widget's `order`, never code.
- Two projects may share an API group (Argo CD and Argo Rollouts,
  `argoproj.io`): a Page `requires` a resource of its own, never the group.
  And two types may share a kind and a plural (Knative's Service and
  Kubernetes' own): a type is its group with its kind everywhere, never the
  kind alone (statuses, icons, `ref`s, events by `involvedObject.apiVersion`,
  the fake's `coreServices`), and a form that names one asks its apiVersion.
- What an object's page shows of another object it names goes through its
  View's `related` (`useRelated`): each `{name, ref, refType}` is read and
  watched as the user, and the summary, the overview and the tabs read it as
  `$related.<name>` (a ScaledObject's target: its replicas, its pods'
  selector). On the page alone, never for a list's rows, which would ask for
  one each. A widget whose object isn't there says so: never fall back to an
  empty selector, which lists every pod. The object with `$related` is for
  showing only: never hand it to an edit, an action or the YAML tab.
- **A group whose types aren't known beforehand** (Gatekeeper makes a kind per
  ConstraintTemplate) is named by `resource: "*"`: in a View's or a Form's
  `target`, a widget's query, a topology's `children` (`lib/anyType.ts`). The
  browser makes it one list and watch per type the clusters serve
  (`useAnyResourceList`), never the backend; a type's own View wins over it.
  A type installed later shows by itself, once its Cluster's
  `status.resourceTypes` names it. Two rows may then share a name: a row's
  identity, and its URL under a Page (`&kind=`), include its kind, and what a
  row needs its type for reads it off the row, never off the query. Such a
  topology child names its parent `by: kind` (its kind, lower-cased). A cell's
  `ref: .` is the row itself, an item that is a reference (a violation).
- An action's `form` opens a Form in place of a confirmation, its `values`
  templates of the object (a Tekton Pipeline's "Start"): the Form shows what it
  creates, and it takes `create` on its first resource's type.
- A form's `list` may be another object's own (`itemsFrom`: the params and
  workspaces a Pipeline declares), an item for each entry, none added or
  removed; `optional` is the path that says one may be left empty. A field's
  `when` asks it only while the values beside it match. A manifest's list is
  made of one by `$each` (each entry read as `item`), and a `$when` may be
  conditions (a `where`), as well as a template: one it turns off is left out.
- A select's options may be a list inside one object (`optionsFrom.path`: an
  OLM package's channels, then the versions of the one picked), one picked by
  the query's `named` (several may share a name, one per catalog, so never a
  get) and starting at its `default`. A pick that the next list lacks goes
  when a field it reads changes. OLM's packages (`PACKAGES_GROUP`) can't be
  watched and are megabytes: kept 5 minutes, never polled. A `namespace` field's
  `optionsFrom` offers only the namespaces its objects are in (those with an
  OperatorGroup), never a name written in the form.
- An action an object waits for (an InstallPlan's Approve) is `primary`: its
  page's main button while its `when` holds and the viewer may run it, Edit
  then in the menu. Never by type in code, nor without its confirmation.
- What another type's newest object says of this one (a Pipeline's last run) is
  its View's `newest`, read as `$newest.<name>` by columns, tables' `order` and
  the summary. It is one list for every row, by its metadata and cells alone,
  so name only `metadata`, `$cells` and a `$status` its cells say; for showing
  only, as `$related` is. A status that is another object's opens it: its
  `status` column says whose with `ref`, as a link's does.
- **Steps an object lists in its own status** (an Argo Workflow's
  `status.nodes`) are its Topology's, in place of its pods, by its view's
  `topology.steps` (`lib/stepGraph.ts`): `path` to them, `next` the ones each
  leads to, `through` those that only group others and aren't drawn, `by` a
  pod's path to its step's ID. On its own topology alone: beneath another
  object it shows its pods, or a list of its type would come whole. Never a
  second graph of them on the Overview. Whose pods are each a step say so in
  the topology's `podGroups` (`by` a path of the pod's to the step's name): the
  Logs tab groups by it. A pod's log opens on its
  `kubectl.kubernetes.io/default-container`.
- A manifest's or a patch's map is made of a list by `$each` with a `$key`
  (Resume, which ends each step that waits), and a map spread with `"..."`
  leaves out the keys `$without` names (a workflow's own labels, submitted
  again).
- A schedule's time zone is the column's `zone`, a template; its value may be
  several schedules, and `nextRun` is the first of them.
- Argo Workflows' `retry` is its server's own (it rewrites the steps and deletes
  their pods): don't imitate it by a patch.
- The Logs tab groups the pods beneath an object by what runs them where that is
  of the object's own API group (a PipelineRun's TaskRuns), and opens on the
  container that ended in an error.
- WebKit (Safari, the macOS app) tabs to text fields alone unless a control has
  a `tabIndex` of its own, so `Button`, `SelectField` and `Switch` set 0: a bare
  `<button>` in a form or a dialog needs `tabIndex={0}` too. A form opens on the
  first required field still empty up to its `autofocus` one (`useOpeningFocus`).
  What code focuses for the user goes through `focusShown`: after a click no
  browser rings a picker by itself.
- A form's `textarea` with `format: yaml` holds fields whose shape only the
  cluster knows (a constraint's `parameters`): checked as it is typed, and the
  manifests read what it says, never its text. A key with nothing after it (`batch:`)
  is refused there: a null is dropped, by the API and by the patch an edit is.
- What an object says by having one thing or another (a scope kept in
  annotations) is a column's `cases`: the value of the first whose `when`
  matches. Never a new `format` for one type.
- A column that is a share of something on the same object says so with `of` (a
  NodePool's CPU `of: spec.limits.cpu`), or with several paths that add up to it
  (an address pool's assigned and available, `format: number`): the value over a
  meter, from the object alone. `used` is for what only Prometheus knows. A summary field only some of
  a type have (a Node's Karpenter pool) is `hideWhenEmpty`, never a "-" on all
  the others. A `ref` names its type by `apiVersion`, or by its group alone, as `group` (a
  `nodeClassRef`) or `apiGroup` (Cluster API's `infrastructureRef`).
- A `table` widget names a type, not its columns: leaving out `columns` takes
  the type's own as its list screen shows them (its View's `columns`
  or `extraColumns`, `used` capacity and `$usage` included), so it follows that view. Set `columns` only when the
  page needs columns the view doesn't have; add ones every list needs to the view.
  The first column is the one that opens the object (its name, `link: $detail`),
  in views and in tables alike: Enter on a row follows it.
  A column with a `priority` is optional, as a CRD's printer column is
  (`kubectl get -o wide`): left out until the viewer turns it on from the
  table's columns menu (`ColumnPicker`), which also hides any column but the
  first and resets to the defaults. What they changed is remembered per
  browser (`lib/columnPrefs.ts`), by type for tables that follow the view.
  Add a field few need as an optional column rather than leaving it out.
  Times have formats of their own (`lib/cron.ts`, `CellValue`): `duration`
  (`{{start}}/{{end}}`), `cron` (in words on hover) and `nextRun` (none while
  the object is paused or not valid); a form's cron field says
  `format: cron`, never a pattern of its own.
  A `status` column whose value is True or False says the state its header
  names (`lib/stateWord.ts`: Ready, NotReady; `Refs resolved` is Resolved),
  so name such a header by its state; one whose False is nothing wrong
  (Suspended, Default) is `format: boolean`: a checkbox, which is clicked
  where actions say they turn it over (`toggles`, the column's header) and
  then asks to run the one offered, as any action does. Ready and Desired printed as two
  counts are one ratio (`readyOfDesired`).
  Long text that is read by a part of it has a short form (`lib/shortText.ts`), all
  of it on hover, in exports, filters and the search: an `image` is its name
  and tag, a `revision` its branch and short commit, and what was generated of
  an object's own name is fainter, told by the object (`generateName`, its
  template's hash, an Argo step's ID), never by how the name looks. An object's Summary
  has the same.
  A row that changes while it is looked at flashes once, whole (`useFlashes`),
  the changed cell fading to its new value: one of the formats that say how
  an object is (`FLASHES`), or a row just created; never what moves by itself (ages, usage), nor when many rows change
  at once. It is the only motion in a table: nothing in one pulses or repeats.
  Printed cells get a format by their column's name or type (`tableColumn` in
  `lib/columns.ts`), never by the object's type: `x/y` is a `ratio` (boxes,
  coloured by the row's `$status`, alike for every type, the figure on hover),
  Restarts a `countAge`, a boolean a checkbox. A cell that says how long ago
  (`14 (2m ago)`) is as of when it was printed, which the backend says on
  those rows alone (`$printedAt`): count on from it, never read it as now.
  A status badge that isn't well says why on hover (`ObjectStatus`), in a
  table and on the object's page: `lib/statusReason.ts` finds it by the shape
  objects share (conditions, containers, a `message` beside the value), never
  by type, else from the last warning event. The object and the events are
  asked for only while the tooltip is open.
  A view's `labelSelector` narrows its type's list screen, on the API server,
  and what a Namespace's Topology lists of it: an operator's version without
  the copies OLM makes in every namespace (`!olm.copiedFrom`). A Page's query
  says its own.
  A view's `sort` is the column its tables are sorted by at first (backups,
  the newest first), until the viewer sorts by another.
  Its `order` is what they start in with no column marked as sorted, as a
  table's own `order` is (those whose status is critical first, by `firstIntents`, the rest as
  listed). A new View of a type that can fail says so, by a status its list
  already reads (`$status` where a column shows it or its cells say it, else
  the printed cell, `$cells.Ready`): another makes the list come whole. What
  is a history (runs, backups) is the newest first instead, by `sort`.
  The menu's "Add a column" lists the keys of the rows' labels and
  annotations: ticking one adds a column of its values (`kubectl get -L`),
  before Age, remembered with the rest as `$labels/<key>`
  (`useColumnPrefs`'s `setAdded`). So a view needs no column for a label.
  A column added so is not in the filters menu: its label is filtered under
  Labels, as every label is.
- Tables don't page: `pageSize` is how many rows tall one is (no taller than
  the screen), and the rest scroll inside it under a header that stays
  (`DataTable`). A screen that is one table (a type's list, a Page's table
  full screen) sets `fill` instead, and has no card around it (the screen
  is the card): its title and count are the top bar's. The table is as tall as the screen
  leaves it (`roomBelow` in `lib/frame.ts`, measured again as the page or
  the window resizes), so the table scrolls and the page doesn't.
  The first column takes the room the others' content leaves, as Linear's
  lists do (`[&_tr>:first-child]:w-full` on `DataTable`'s table): the rest
  keep their content's width, so a page changing width (a panel sliding, the
  window resized) moves only the name's edge, never every column at its own
  pace. Don't give another column a share of the slack.
  Every table runs to the edges of what holds it (`CardEdgeContext` in
  `molecules/cardEdge.ts`): a line under the title and toolbar, no border
  or margin of its own, its outer cells lined up with the title. On a card
  (`WidgetFrame`'s `flush`, an object's Conditions, Labels and Annotations,
  a chart's table) to the card's sides and bottom; on a screen that is one
  table (`PAGE_EDGE`: a type's list, a Page's table full screen) past the
  page's padding to its card's. What holds a table but isn't its edge
  (another card, the details panel, a portal under a list) sets it back to
  null.
  How many rows it shows is always beside its title, small, gray and mono,
  never on a line under it; while the viewer narrows them (the search, a
  column's values, labels, a Page's filters, defaults too) and they leave
  fewer, it is `x/y` (one that leaves every row says just x)
  (never "x of y": that is an object's place among its rows, `RowSteps`), y
  what the table's own query matches (a Page's filters reach
  `ResourceTable` as `filterWhere`, apart from its `where`). A table reports it
  (`useReportCount` in `molecules/tableCount.tsx`) to the title that
  provides `useTableCount`'s `report` (`WidgetFrame`'s, a list screen's
  `PageHeader` `count`); the details panel provides none, so an object's
  tables never count for the list behind. With no title, the count goes
  in the table's toolbar row.
  Every table's toolbar ends in a "…", right of the columns menu
  (`TableMenu`): Download as CSV, JSON, Markdown or YAML (the rows it
  lists, in its order, under the columns shown, values as read, not as
  drawn) and "Copy kubectl command" (`kubectl get` per cluster and
  namespace: each cluster the filtered rows are in a `--context`, the
  namespaces ticked in the Namespace column's filter, else the scope's;
  none for the local store). A file is saved through `lib/download.ts`,
  which in the desktop app asks the app's save dialog
  (`kubernetic:save:`): its webview downloads nothing.
  Under 28rem of toolbar (`@container/toolbar`, on `DataTable`'s toolbar
  row: a few things) the filters, grouping and columns menus leave the
  toolbar for the "…", as its submenus (`ToolbarMenu`, `InTableMenu`), the
  "…" carrying their dot. A new toolbar menu is a `ToolbarMenu`, so it
  moves with them.
- A table's rows start in the API server's order, by name, unless its `order`
  says what comes first (`lib/order.ts`: a ScaledJob's Jobs and pods, those
  running, then the newest), in place of its view's `sort`; a column the
  viewer sorts by comes before it. It
  is read off the list as a `where` is, so its paths count for a
  metadata-only one.
- Rows are grouped as Notion groups them: the table's menu beside the
  filters (`GroupByMenu`) picks a column, any that can be filtered but the
  first, and each value gets a header with its count that folds its rows
  away (`DataTable`'s `group`: headers are lines of the virtualized list;
  the keyboard and the details panel walk the rows shown, past headers).
  A table's `groupBy` (a path) is its own grouping; the viewer's pick is
  remembered per browser (`lib/groupPrefs.ts`), as columns are. Only the rows in view are rendered, and the focused and
  selected ones wherever they are, since the keyboard and the details panel
  find those in the DOM (`tableFocus.ts`): never look up another row there.
  Scrolling renders the table each frame, so a row (`DataRow`) renders again
  only when its object, its columns or its state change: memoize a table's
  columns and its `rowActions` (a new one each render rendered every row
  again on a click that opened the panel), and keep hooks out of cells that don't need them (a query per
  cell, or a closed dialog per row's actions, is what made 1k rows crawl).
- Tables filter by column in the browser, not by a widget's own list of
  options: the filters menu (left of the columns menu) lists every shown
  column, opening its values to tick, any number
  (`lib/columnFilters.ts`, `ColumnFilters`); what is ticked shows beside the
  search box, a chip per column with each value's × to take it off (one cut
  short says all of it on hover, `TruncatedText`), scrolling
  sideways rather than wrapping. Nothing declares a column filterable and
  it may have any number of values, one included: only ages, `$usage` and
  objects have nothing to tick. Labels and Annotations close the menu,
  whatever columns are shown: by key, each opening "Exists", "Does not
  exist" and the values the rows hold for it (none where an annotation's is
  longer than a label's may be), read as a label selector is and picked as
  its terms (`key=value`, `key`, `!key`): the picks of one key widen,
  another key narrows (`metadataFilterOptions`). Don't add a labels column to filter by one. A stat or chart the table lists in `filterBy` shows there too, in
  the same chips and in the menu's "From this page", not in the card's header; "Reset to default"
  takes it off too.
  The menu's button carries a dot only while the filters differ from the
  defaults. A column's `filterDefault` is what
  starts ticked (repositories: Archived `false`); set it in the view rather
  than adding filter options to a Page.
- **A type's columns are its own, as `kubectl get` prints it**
  (`lib/columns.ts`): lists and watches ask each API server for a Table
  (`adapters/kube/tables.go`, `includeObject=Object`), so a list answers with
  the table's `columns` and each object with its row in `$cells`, by column
  name; a CRD's printer columns are read by their JSONPath instead. Those
  `-o wide` shows are optional. The portal adds only what a fleet needs: the
  name opens the object, Cluster and Namespace follow it (each only when the
  list spans more than one; each opening what it names, formats `cluster` and
  `namespace`: the cluster's Explore screen, the Namespace on the row's
  cluster; never the local store), and Age counts on: by itself, each `Age` rendering
  again only as its text changes, off the one timer of `lib/clock.ts`
  (`useAgeText`; never a timer per row, nor a render of the table per second).
  So Views of
  Kubernetes' own types set no `columns`: only `extraColumns`, for what the
  server can't print (`$usage.cpu`, `$usage.memory`, a capacity with its
  `used` meter, which takes the place of the column of the same header).
  Inheriting a type's columns is the preferred way, for every type: don't
  write them by hand. A view sets `columns` (which replace the type's, and
  stop following it) only where its table says too little, as Events and
  CRDs printing little or none of what a fleet needs do; never to restate
  what the type prints (its Ready as `$status`, Desired and Ready as `x/y`),
  and a column it lacks goes in `extraColumns`. Cells are printed as of the object's last change: a
  duration in one ("Last Schedule") doesn't count on. The fake prints the
  same tables (`api/fake/printers.ts`): keep it in step with kubectl's.
- On a Page, tables drill in under it: `/p/<page>/<widget>` is the table
  full screen (`PageTablePage`, with the filters it binds to, its rows
  opening the details panel whatever its `rowClick`; a table's title
  opens it, as V does the table under the pointer, else the first; its top
  bar offers what its type's list screen does, "Open in Studio" in the title's
  "…" and creating as the bar's + (`useViewStudioItem`, `useCreateResource`),
  the card's own "New" giving way), and
  a row's name opens
  `/p/<page>/<widget>/<name>?cluster=&namespace=` (`PageObjectPage`), whose
  type comes from the widget's query, with breadcrumbs back through the table
  and ↑/↓ through the rows it last showed (`widgets/drill.tsx`), else its
  query's. A stat's title opens `/p/<page>/<stat>` the same way: the table
  of what it counts (`statTable` in `pages/pageTable.tsx`), its `where` the
  table's filter on arrival, a chip taken off as any page filter
  (`useStatFilter`, `PageStateProvider`'s `initial`). It is that table's
  default: no dot on the filters menu while it's on, and "Reset to default"
  puts it back (`useActiveFilters`' `changed` and `reset`). A chart's title
  opens `/p/<page>/<chart>` alike (`chartTable`), its rows grouped by the
  chart's `groupBy`, and each of its bars (a chart that isn't `selectable`)
  is a link there filtered by that group (`?group=`, `useChartFilter`), its
  default as a stat's `where` is. Don't give a stat or a chart a table of its own on the
  Page to show what it counts.
  Elsewhere (and inside an object's detail) links go to `/r/...`.
- Esc goes up: `PageHeader` sends it to the nearest breadcrumb before the
  screen's own that links somewhere (an object to its list, a Page's table to
  the Page), through `useEscape` (`lib/useKeyShortcut.ts`), which waits its
  turn: not in a field or an editor, not while a dialog, menu, popup or the
  details panel is open, not when the focused thing took the key (a table's
  row steps out first). So a subpage gets it by its `crumbs`, not by code; a
  full-page form opts out (`escapeToParent={false}`). No table takes the
  focus on arrival (T goes to the first one): a focused row would take the
  first Esc, and the focus from an object's tabs. Where the screen was
  opened from any of its crumbs (the entry just behind is it: an object
  from its Page, not its table), Esc goes back there (`useGoUp`), scrolled
  where it was, as ⌘[ leaves it; never push it anew then. Else it goes up a
  level at a time. / focuses a table's
  search box (`useSearchKey` in `tableFocus.ts`): the table the focus is
  in, else the one under the pointer, else the page's first; that box alone
  shows the key while empty, following the focus and the pointer, so the
  hint says which (never a key cap on every box). Esc there leaves the box,
  its query kept, focusing nothing (never a row, which would look
  selected), and goes no further (the details panel stays: its `onEscapeKeyDown`). Back and forward are
  ⌘[ / ⌘] and ⌘← / ⌘→ (`app/navHistory.tsx`), outside fields, and the
  mouse's own buttons, which only the desktop app binds (a browser goes back
  by itself).
  ? lists every key (`ShortcutsDialog`, also the user menu's "Keyboard
  shortcuts"): a key bound anywhere goes in its `shortcutGroups` too.
- A screen's title and actions are the top bar's, not the page's: `PageHeader`
  renders them into `AppShell`'s `data-slot="top-bar-title"` (left) and
  `"top-bar-actions"` (right, before the scope and time range pickers), and
  nothing in the page. Its breadcrumbs lead to the title there, which stands
  for the last crumb (a screen with no title shows its last crumb as one);
  they give way before the title and a phone shows the title alone. The description is the title's
  tooltip, and the tooltip of the Page's sidebar entry. The bar has no
  back/forward buttons (the desktop app's window bar has them), and the
  sidebar's button only while the sidebar is hidden, left of the title
  (always on a phone; never where the window bar has one, before its back
  and forward). Hidden, the sidebar leaves the screen whole (`offcanvas`,
  never an icon rail), out or hidden as `lib/sidebarOpen.ts` says,
  remembered per browser. `[` toggles it (its rail too) and the history keys go back and forward. Outside
  the shell (a story) the header stays in the page. Under 60rem of bar (its
  own width, `@container topbar` in `index.css`) an action with an icon
  shows only that: so give every action an icon, and a tooltip or `title`
  that names it.
  A screen's secondary actions go in the "…" after the title's star
  (`PageHeader`'s `menu`, menu items), not as buttons on the bar's right: a
  Page's "Open in Studio" (S) and a list's (its view) are, S alike, as is an
  object's: always "Open in Studio", never "Edit in Studio". Creating stays
  on the bar: a list's "Create from YAML" is a + alone (its tooltip names
  it), and where a Form gives "New …" the YAML editor is the "…"'s instead,
  so the bar has one way to create. Whether a Page is built-in or
  customized is the Studio's to say, not the Page's bar.
- The page is a card (`AppShell`): the top bar and the content under it share
  `bg-sidebar`, rounded, with `bg-background` around it and in the sidebar
  (`AppSidebar` sets `--sidebar` to it on itself). Three surfaces, each a
  step lighter as it comes forward, in light mode and in dark: the
  background (behind), the page (`--sidebar`: the page's card, the details
  panel, the Studio's chrome), and the cards on it (`--card`: widgets,
  stats, an object's Summary, popovers; white in light mode). The page is
  always halfway between the other two (`page` in `lib/theme.ts`, a
  `color-mix`), so a Theme sets only `background` and `card` and keeps the
  steps. What stands on the page as a card is `bg-card`, never
  `dark:bg-background` to set it apart (that sinks it in dark mode); what
  stands for a page (the Studio's object preview) is `bg-sidebar`, and what
  is behind a canvas (the Studio's) is `bg-background`. A table's rows stand
  on a card wherever it is: on a screen that is one table, the table itself
  (its header down, `PAGE_EDGE`) is `bg-card`, the toolbar above it the
  page's. What paints over a
  surface opaquely to match it (a table's sticky header) reads `--surface`,
  which each `bg-*` surface sets (`index.css`). Light or dark is the
  user menu's pick, remembered per browser (`lib/colorMode.ts`,
  `idp.colorMode`): dark until they pick, and never remembered from a box on
  another page, whose `theme` option says which. The window never
  scrolls, in the browser and the desktop app alike: the page scrolls in
  the card's box, under the top bar and inside the card's sides, its
  scrollbar the card's, never the window's (`data-page-scroller` in
  `AppShell`, under `data-page-box`; `scrollInBox` in `lib/frame.ts`, run
  by `main.tsx`), the details panel beside it and the terminals under it
  apart, the layout as tall as the window. What scrolls or measures the
  page goes through `lib/frame.ts` (`pageBox`), what sticks to its top
  sticks at `--page-top` (0 there), and the box takes the focus so the
  keys scroll it. Only Storybook scrolls the window, the card as tall as
  the page and its frame what sticks: the bar's wrapper and a strip
  `sticky bottom-0` with the bottom corners (`corner`, a radial gradient
  over what scrolls past). The bar is the card's: only a line fading at both
  ends is under it. The details panel in its column is a second card. A
  phone gets no frame. The sidebar's rail is clicked to collapse and dragged
  to resize (`SidebarRail`, `idp.sidebar.width` per browser, collapsing well
  past its narrowest); its line, and the panel's handle, are the card's own
  border lit up on hover: 1px, on the border, and gone before the corners
  start to turn. The sidebar is above the top bar (`z-30`) for that.
- The details panel (`ResourceDetailSheet`) opens on Space alone: a click on
  a row selects it (`"browse"`), and the open panel follows it. It is a column of the layout, never
  over the page: it renders in `AppShell`'s `data-slot="details-panel"`, a
  flex item beside the page, and only says how wide it would be
  (`--details-panel-width` on `themeRoot()`). The layout does the rest: the
  page keeps 360px (`lg:min-w-[360px]`) and the column gives way, so the
  panel narrows with the window and is dragged no wider. The terminals dock under both, the page and the panel: the column ends above them
  (`--terminal-dock-height`). Don't size the page
  from script to make room for it, nor follow the window: that lags behind a
  resize. A screen under 1024px is covered instead, as by a sheet. Full
  screen (F) keeps the panel in its column, so the object isn't mounted
  again and the page behind doesn't reflow: the panel sets `data-fullscreen`
  on the column, which goes over the rest of the shell (`z-50`). The column
  is a layer of its own (sticky), so never raise the panel alone: it stays
  under the sidebar and the top bar. So what a panel or a squeezed page shows lays out by its
  own width, never the window's (`lg:`): `@container` (`@3xl:`) around a few
  things (a card's header, the top bar), and `useWidthSteps`
  (`lib/widthSteps.ts`, a `data-*` attribute per width: a Page's grid, a
  cluster's resource types) around a large part of the page. Never a
  container above the page or a Page's widgets: WebKit restyles everything
  under a container each time it changes size, a Page's every table cell
  each frame of a slide, which halved the desktop app's frame rate. Nor
  set a variable that changes as something slides on the root
  (`themeRoot()`): that restyles the whole document in WebKit too; set it
  on what reads it (the panel's on its column).
  The panel and the sidebar slide on one curve, `--slide-duration` and
  `--slide-ease` (`index.css`): never `ease-linear`, and nothing inside them
  on a clock of its own. As either starts to slide, the page's
  `useWidthSteps` layouts take the width it will end at
  (`pageWidthChanging`), so a Page that will be one column is one at the
  click, the row held in place in that same frame (`holdInPlace`,
  `reflowing`), never switching halfway (a frame of everything misplaced).
  The column's width is the motion: the panel inside is as wide as it will
  be while it slides (`sliding`, from `clampWidth`), so it slides in whole
  and nothing in it wraps anew each frame, and it doesn't move by itself.
  Opening, the object renders once the panel has slid in, and fades in
  (`bodyShown`): its first layout stopped the slide halfway in WebKit. It
  is rendered again only when it is another one (`PanelBody`), and a Page's
  tables read the panel's selection each for its own row (`usePanelRow`,
  `usePanelShowing`): opening the panel renders the table it came from alone.
- A page that changes width keeps what the reader was looking at where it is
  on the screen (`lib/scrollHold.ts`): the row the details panel shows while
  it is in view, else what is at the top of the view. `AppShell` runs
  `keepTopSteady` for the sidebar hidden or shown and the window or the panel
  resized; the panel opening and closing holds its row (`holdInPlace`). Both
  scroll through `scrollPageBy`, in a box only its root, never the window's
  page. A new thing that changes the page's width needs nothing more.
- IDP CRD types live in `ui/src/api/idp.ts`; keep them and the seed YAML in step.
- `ui/src/api/client.ts` is the backend seam; the fake in `ui/src/api/fake/`
  must keep behaving like the real API (fan-out, 403/404/409/422/503, controllers,
  watches with 410 on an unknown resourceVersion).
- Lists, objects and logs are watched, not polled: `useResourceList`,
  `useResource` and `useLogs` mark their query `meta.watch`, and
  `ui/src/api/watch.ts` runs a watch or log follow (over one `/api/watch`
  WebSocket) while the query has observers, patching what arrives into the
  cache. Cached data never goes stale; polling is only the fallback when a
  watch fails, or a fetch got no answer (5xx, `unanswered`: a first load in
  an outage too short for the cluster's phase to change), every 5s with its
  error kept on screen meanwhile (`meta.keepError`). Don't add
  `refetchInterval` to them.
- **A list comes by its objects' metadata and cells alone whenever what
  shows it reads no more** (`ListQuery.metadataOnly`, the backend's
  `includeObject=Metadata`; `lib/slim.ts`): a table whose columns (shown or
  not), `where`, filters and grouping read only `metadata`, `$cells`,
  `$cluster` and a `$status` its cells say (`STATUS_FROM_CELLS` in
  `lib/k8s.ts`: Kubernetes' own types, read as `displayStatus` reads the
  object), a stat or chart alike, and a topology's types whose badge and
  View `topology` read no more. A few times fewer bytes, listed and watched.
  It is a cache entry apart that never stands in for an object
  (`fromCachedLists`; its watch patches no object's entry). A whole list of
  the same query, cached or on screen, serves it instead (`resolveList`), and
  none is fetched before the Views are known, so a page never lists a type
  twice. A row's menu fetches its object whole when opened, its actions and
  edits waiting for it (`ResourceActions`' `partial`). A `$usage` column is
  metadata-only for the types `USAGE_FROM_METADATA` names and by a `pods`
  template of the row's metadata.
  Never read past `metadata` and `$cells` of a list made metadata-only:
  teach its decision the path instead, or ask for that row whole when it is
  looked at, as a row's menu and a usage cell's tooltip do.
- A `[*]` in a path reads a list, or a map's values whatever their keys (a
  Longhorn Node's `status.diskStatus[*].storageMaximum`): a column's and a template's values, a
  `where`'s (`eq`, `in` and `exists` hold when any of them does; `neq`, `notin`
  and `missing` when none does) and a topology's `children[].by` (the pods whose
  `spec.volumes[*]` name a SecretProviderClass).
- What nothing covers is a query's `uncoveredBy` (`lib/coverage.ts`,
  `useWidgetList`: a stat's, a chart's or a table's, not a select's options):
  the namespaces no running Velero schedule includes, by the names or globs
  another type lists, each cluster by itself; one that doesn't serve that type
  is left out, never counted as uncovered.
- Objects of Kubernetes' own that say something about a tool only where it runs
  (the LoadBalancer Services of the clusters with MetalLB) are a query's
  `servedWith`, a type those clusters serve (`onlyServing` in
  `lib/requires.ts`), so a cloud's never count among them.
- What controls the objects of a list, where only their `ownerReferences` say
  it (Trivy's reports of a workload), is a query's `ownedBy` (`lib/owned.ts`):
  the owner's `uid`, `through` the type between them (a Deployment's current
  ReplicaSet). It reads metadata alone, so a list of reports never loads their
  findings; a tool's names and labels are hashed where they are long, so don't
  match by those.
- A View's tab that is another tool's (a workload's Security, from Trivy
  Operator) says what it `requires`, as a Page does: it is there only where the
  object's cluster serves it. Tabs on Kubernetes' own types stay in the seed's
  `views.yaml`.
- A `detail` widget's `rows` take a `where` and an `order`, as a table's do (a
  report's vulnerabilities: those with a fix, the critical first).
- **Reports that hold every finding are listed by their printed counts**, and
  read whole one at a time, once opened: their tables are `rowClick: details`,
  never `select`, `hideWhenEmpty` or `hideWhenForbidden`, which list them whole.
- A table that means something only with rows in it says `hideWhenEmpty`; one
  whose emptiness is news says what it means (`emptyText`: a backup that
  copied no volume's files).
- A `logs` widget (`LogsWidget`) shows the logs of the pods its query lists, or
  by `lines` (a `where` on each line's fields, JSON or logfmt,
  `lib/logFields.ts`) only those about one object: each Flux type's "Controller
  logs" tab, as `flux logs --kind --name`. A line in plain words has one field,
  `object`, where it names one as `Kind(namespace/name)` (Strimzi's operators). Give an operator's types the same tab
  in their Views, never code. The lines are looked for in what the viewer holds,
  a pod's last 1,000.
- What a Page or View asks for in a version the cluster doesn't serve comes in
  the one it prefers (`mapping` in `adapters/kube/objects.go`): name the
  current version in the seed (Flux's `notification.toolkit.fluxcd.io/v1`),
  and older installs show too. Only fields both versions have may be read.
- Current CPU and memory (`kubectl top`) come from metrics-server
  (`metrics.k8s.io`), never Prometheus: RBAC scopes it per namespace, and it
  can't be watched, so its lists poll. Tables show it with `$usage.cpu` and
  `$usage.memory` columns (`lib/usage.ts`), matched by a pod selector or the
  column's `pods` template: what is used now, as `kubectl top pod` says it,
  never over a bar. Hovering a cell says its share of what the pods request
  (a Node's, of what it can allocate): from the row when it is whole, else
  from that one object, asked for while the tooltip is open (`UsageCell`'s
  `objRef`, `shareOf`), so no table lists whole for it. A row that is only
  its metadata tells its pods by what its cells say (`podMatcher`): the
  `Selector` its type's table prints (a Deployment's, DaemonSet's,
  ReplicaSet's, Job's, Service's), a StatefulSet's by the names it gives
  them (`<name>-<ordinal>`); so their tables stay metadata-only
  (`USAGE_FROM_METADATA`); detail pages sum an object's pods (`PodUsage`: beside its name, the details on hover,
  never a row per pod: its Pods table has them; a pod's containers have one each);
  a Namespace's are every pod in it (`useNamespacePods`, the list its Pods
  screen shares), its history every pod there ever ran.
  Prometheus (`Cluster.spec.metrics`) is for history and PromQL:
  `GET /api/clusters/{cluster}/metrics/query_range` queries the Service the
  `Cluster` names (never one the request names) through `services/proxy`, as
  the user. `spec.metrics` is a list (an operator's own Prometheus beside
  the platform's: Crunchy's), every one an entry, one `default: true`
  (unmarked, the only one; never a Prometheus outside the list),
  and a widget, trend or `used` column picks one by name (`source`,
  `?source=`; `lib/metricsSource.ts`: read it through `metricsSources`):
  a source a cluster doesn't name is its default. Built-ins name no source:
  they ask the default, and only a user's own Pages and Views pick another,
  since which Prometheus has what is each installation's. Discovery offers the other Prometheuses
  it finds as sources (those that answered checked), named
  `namespace/name`, never abbreviated nor edited there: another name is
  the Cluster's YAML. A request names a source, never where it is. PromQL the UI writes lives in `lib/promql.ts`, and the fake
  answers only those shapes. History matches a workload's pods by the names
  its controller gives them (`workloadPods`), so a rollout keeps its past.
  Charts over time are `timeseries` widgets (templated PromQL, escaped for
  PromQL strings, reading `range.rate`, `range.step` and `pods`), drawn by
  `TimeseriesCard` over the top bar's time range (`app/timeRange.tsx`, key
  M), always there, inert while none is on screen. Its title says, on
  hover, the PromQL as sent, highlighted and wrapped, to copy
  (`MetricsTitle`, `lib/promqlHighlight.ts`): nothing more. One on a Page that
  says enough without it is `hideWhenUnmonitored`. Where what it charts has
  another metric for each kind it may be, each query says its kind in `when`
  (a ScaledObject's replicas: its Deployment's or StatefulSet's own, never its
  HPA's, which KEDA deletes while it is paused). Metrics tabs are View
  `tabs` with `placement: afterOverview`, not code: add a type's there.
  Built-ins read only what a standard install exports (an operator's own
  exporter, kube-state-metrics' defaults), never a custom config's metric,
  and no fallback between sources: less information beats a broken chart.
  The one exception is a config the project itself maintains but its install
  leaves out (Cluster API's for kube-state-metrics, `core/config/metrics`):
  charts of its metrics are `hideWhenEmpty`, so they are there only where it
  is. One on a type of its own goes on the `overview`, not in a Metrics tab
  that would be empty without it.
  A stat's or a chart's `trend` draws its history behind the card
  (`widgets/trend.ts`): a stat's summed into one (its `legend`, when set,
  splits only its full chart: each database's uptime under "Postgres
  uptime"), a chart's a layer per group its `legend` names, in that
  group's color. A legend's `metric.$cluster` is the cluster that answered
  (a `timeseries` widget's too: across clusters, series of one legend are
  summed). A trend that draws something other than the card's count (how many
  a day, where the card counts those there are) says so in its `title`. A
  counter is asked as it is exported: one that isn't there until first
  counted needs a zero beside it (`or 0 * <one always there>`), one with a
  series per object is never `increase()`d, and a count is `round`ed.
  A stat with `value: share` shows the share of the time range its trend's
  series held (each 0–1 a step: uptime), every series' every step alike,
  to its nines (`formatShare`: 99.95%, never 100% short of it), their mean
  behind it. It is about time, not objects: its title opens the chart alone
  (no table, no switch, no list actions), its `query` only says whose
  Prometheus answers. Any other card with a trend has its table full screen
  (`/p/<page>/<widget>`) show both at once: the trend over the table, a
  slim card to hover (`TrendCard`'s `slim`, with its own Chart/Table switch
  to its values, as every chart card has), and the table under it as tall
  as the screen leaves it (`fill`). Never a switch between the trend and
  the table, nor tabs. Prefer it to a separate timeseries for what a card
  already counts.
- Caching lives in the browser's query cache, which is per user. The backend
  keeps no responses: users see different things, and RBAC answers every
  request. The only state a cluster client keeps (client-go's discovery and
  REST mapping) belongs to one caller's `ClusterAPI` and never serves another.
  A window's tabs share its cache and its one `/api/watch` socket. The desktop
  app's windows have a cache each, and a query's first load copies another
  window's answer (`api/windowCache.ts`, `orFromOtherWindow`, over a
  BroadcastChannel) and watches on from its version; fetching again always
  asks the cluster. Never share what may hold a Secret's values
  (`isShareable`). A tab torn off is handed all of it at once, before its
  window's first render (`api/windowHandover.ts`: config, user, lists,
  histories), and on macOS that window is transparent until its page says it
  is painted (`sayPainted`, `setUnseen`; 700ms at most), never hidden: WebKit
  paints nothing in a hidden one. So it shows whole, in one paint: what a
  first screen needs goes in the handover, never fetched before it renders.
  Every `/api/` answer is `Cache-Control: no-store` (`noStore`). Never
  persist the query cache to storage.
- Text is not selectable, as in an app (`body` in `index.css`, the pointer an
  arrow over it), except what is there to be copied or typed: fields and
  editors, `pre`/`code`, logs, errors (`role="alert"`), an object's values
  (`dd`, not inside a link) and what says `select-text` (a Page's Markdown, an
  object's name). A table's cell is copied from its tooltip (`TruncatedText`),
  never by selecting rows. Opt a new place in with `select-text`; never turn
  selection back on for a whole screen.
- **A Secret's values are read in two places only: its YAML tab, and an
  edit** (the Edit YAML dialog, or the Form that created it, several objects
  and all). The tab and the dialog open on them decoded, all in one text
  (`lib/secretText.ts`, `useObjectDraft`), the manifest a click away.
  Everything else has Secrets by their metadata and their row's
  cells alone (`metadataOnly` in `api/client.ts`, the backend's
  `metadataOnly`, a Table with `includeObject=Metadata`): lists, watches,
  the object's other tabs, every table, stat, chart and template. So the
  printed Type and Data (how many keys) are there, never the keys or
  values: read them as `$cells.Type` and `$cells.Data`, never `type` or
  `data`. Nor is `kubectl apply`'s annotation of what it applied
  (`last-applied-configuration`), which holds the values: the backend leaves
  it out (`stripped` in `adapters/kube/tables.go`). Those two places ask for the object whole (`wholeRef`, which sets
  the symbol `WHOLE` in `api/types.ts`: a symbol, so a Page's or Form's
  query, which is YAML passed on as written, can never carry it; a list is
  never whole, whatever it carries: `listMetadataOnly`). That is a cache
  entry apart, which scans of a type's lists never read (`isList`), dropped
  with the last screen showing it (`unkept`); the metadata is cached as any
  type's is. And `getPath` (what every column, template, `where` and widget
  reads through) gives nothing for a Secret's `data`/`stringData` and
  strips them from a Secret it returns, so no Page, View or Form can show or
  send them on; only a Form's edit reads them back (`secretData`). Never
  call `wholeRef` anywhere else, never make "whole" a plain field a query
  could carry, nor pass `secretData` outside `formValues`.
- Stories run against the fake backend. Use `parameters.persona`,
  `parameters.fakeBackend`, `parameters.route`/`routePath`.
- `pnpm typecheck` and `pnpm build-storybook` must pass, and so must `make test`
  (go vet, go test, typecheck).

Design decisions (access, identity, metrics, navigation, product) live in
`docs/design/`. Read the relevant doc before changing auth, or
`Cluster`/`AccessPolicy` semantics.

**The repo is public: write it for a public reader.** Docs, design docs,
comments, commits and PRs say what Kubernetic does, how and why, for its users
and contributors. Nothing commercial goes in: no prices or contract terms, no
sales reasoning or positioning against competitors, no customer or prospect
names. That the core is Apache-2.0 and `ee/` needs a key under `ee/LICENSE` is
public; comparing how other tools solve a technical problem is design.

## Access model

Full rationale: `docs/design/access-model.md`.

The backend holds **no credentials that act for users**. Kubernetes RBAC is the
only enforcer; the IDP never decides on its own whether a user may do something.

- **The hub never asserts identity.** It relays the user's IdP-signed token and
  nothing else. Whatever acts on that token verifies it itself, in the target
  cluster, so a compromised hub can only misuse live tokens within their own
  permissions, never mint an admin.
- **Per-cluster access, in order of preference:**
  1. `oidc`: the API server trusts the IdP; the hub forwards the user's token
     as the bearer. Nothing is installed in the cluster.
  2. `agent`: for clusters that can't trust the IdP or can't be reached. A small
     in-cluster agent dials out to the hub, verifies the token's signature
     against the IdP, and impersonates only the user and groups from its claims
     (prefixed, e.g. `oidc:`). Its `impersonate` rule is limited by
     `resourceNames` to the mapped groups.
- **Never** give the hub impersonation rights or an admin ServiceAccount (the
  Rancher model). Hub compromise must not mean every cluster is compromised.
- User requests never fall back to a ServiceAccount. The only IDP-owned identity
  is a narrow ServiceAccount for the IDP's own controllers, limited to
  `portal.kubernetic.com` resources on the hub (and, where
  `auth.oidc.sessionStore` is set, the one Secret it names).
- `AccessPolicy` grants nothing at request time: a controller renders its
  `rules` into `Role`/`RoleBinding`s on each cluster. `ui.pages`/`ui.studio`
  only gate the IDP's own screens. The UI shows or hides actions based on
  `SelfSubjectAccessReview`/`SelfSubjectRulesReview` made as the user.
- A View's actions run as whoever clicks them and are written by
  whoever edits views, so every action asks first: its confirmation has the
  exact patch or object behind "Show changes", and no summary line to repeat
  it (`lib/actionPlan.ts`: what runs is what was shown, `{{now}}` included). An
  action's `create` makes only the kinds config's `actions.create` lists
  (config, never a CR; Job and CNPG Backup run locally, none when unset in
  oidc mode), only in its object's own namespace, and never RBAC objects,
  Secrets or ServiceAccounts, which config load refuses too. With a `patch`,
  its `before` annotates other objects of the same cluster first, in order,
  stopping at the first that fails (Flux's "Reconcile with source": the
  source, then the object): annotations are all it can write on what isn't
  its own object, never on those same forbidden kinds, and the confirmation
  shows each one's patch. That limit is the shape of the field, so it needs
  no config; never widen it to a patch. An action's `open` names where, on
  what its `create` made, a controller answers with a link (a Velero
  DownloadRequest's `status.downloadURL`): it is offered, with its host, for
  the user to open (http(s) only, `offerToOpen`), never opened by the action.
  Don't let an
  action run without its confirmation, nor take its limits from the hub.
- An action's `status` patches the object's `status` subresource (a PATCH with
  `?subresource=status`), for controllers that take their orders there (Argo
  Rollouts' promote, abort, retry), after its `patch` (told to go on while
  `spec.paused`, Argo Rollouts starts the same pause again). RBAC grants it apart
  (`rollouts/status`), and the backend takes `status` alone, never of the
  portal's own objects. Its `share` divides a whole among a list's items (a
  Knative Service's traffic, in percent): `give` to the one `to` names, the
  rest shared as it was (`lib/actionPlan.ts`, `planShare`), sent as a merge
  patch of the list. Its `replace` makes a field what an object picked in
  its `inputs` has (`{{picked.<input>…}}`: undo, from a ReplicaSet's template),
  sent as a merge patch of what differs. Both are in "Show changes", as all else.
  A `patch` with a `$when` goes only when that renders to something (a promote
  ends a pause by hand too, `spec.paused`), and only then takes `patch` on the
  object itself, not its status alone.
- No shared informer cache filtered per user: list/watch calls run as each user.
  Size the multi-cluster fan-out for that.
- Tokens (ID and refresh) live in an encrypted server-side session, never in
  browser JS.
