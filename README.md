# Kubernetic

The Kubernetes-native developer portal, for your desktop or your whole team:
one portal for every Kubernetes resource, on every cluster.

[Website][website] · [Discord][discord] · [Releases](../../releases/latest) ·
[Changelog][changelog] · [Discussions](../../discussions)

![Kubernetic's Overview: six clusters, their nodes and pods, and the pods that need attention across the fleet](docs/images/overview.png)

## What it does

- **Every resource, every cluster.** Any type a cluster serves, CRDs
  included, listed across all your clusters and namespaces at once, with the
  columns `kubectl get` prints. Lists are watched, not polled, so what you
  see is what is there now.
- **Topology.** What manages an object and everything it manages in turn:
  a Deployment down to its pods, a Flux Kustomization down to what it
  applied, a Service to the pods it sends to.
- **Built from Kubernetes resources.** The portal's own screens, list views,
  forms and navigation are custom resources (`Page`, `View`, `Form`,
  `Profile`, `Theme`): version them in git and roll them out like anything
  else. Design them in the built-in Studio, or start from the built-in
  ones.
- **Self-service.** Forms that create what your platform offers (a web
  service, a namespace, a Postgres database), with the YAML they'll apply
  shown alongside.
- **Metrics and logs.** CPU and memory from metrics-server, history from your
  Prometheus, logs followed live.
- **As you, never as an admin.** Every request reaches the cluster with your
  own credentials, so Kubernetes RBAC alone decides what you see and do. The
  portal holds no credentials that act for its users.
  [How it works](docs/design/access-model.md).

## Editions

| | Desktop edition | Portal edition, Free | Portal edition, Premium |
|---|---|---|---|
| **Runs** | On your machine, with your kubeconfig | In a cluster (the hub), shared by your team | In a cluster (the hub), shared by your team |
| **Signs in with** | Your kubeconfig's credentials | Your identity provider | Your identity provider |
| **Clusters** | Every kubeconfig context | Up to 2, the hub's own included | As many as the license covers |
| **Cost** | Free | Free | A license key |

One binary does it all. The Desktop edition and the Portal edition's Free
tier need no license key; Premium, for a team with more clusters, does. See
the [website][website].

## Install

Kubernetic supports the Kubernetes versions that
[Kubernetes itself still maintains](https://kubernetes.io/releases/). Older
ones may work, but aren't tested or fixed for.

### Desktop edition

Download the app for your system from the
[latest release](../../releases/latest):

- **macOS:** `Kubernetic-<version>.dmg`, signed and notarized. It replaces
  Kubernetic 4.x in place.
- **Windows:** `Kubernetic-<version>-windows-amd64.exe`, or `-arm64.exe` for
  Windows on Arm, signed. It needs WebView2, which current Windows has. It
  reads your WSL distro's kubeconfig too.
- **Linux:** `Kubernetic-<version>-linux-amd64` or `-arm64`. It needs GTK 4
  and WebKitGTK 6.0 (Ubuntu 26.04 or newer).

Open it: every context of your kubeconfig is a cluster. Nothing is installed
in them.

### In a browser, from the command line

The CLI is in the same release (`kubernetic-<os>-<arch>`). Run it with no
arguments:

```sh
kubernetic
```

and open <http://127.0.0.1:8080>. It is the Desktop edition in your browser:
your kubeconfig, nothing to configure, listening on your own machine only.

### Portal edition

The docs have a [step-by-step guide](https://docs.kubernetic.com/portal), from
an empty cluster to your team signed in. This is the short version; if you get
stuck, ask on [Discord][discord].

You need a Google OAuth client that allows the redirect URI
`https://<your host>/api/auth/callback`, and a cluster that accepts your
users' Google tokens, as GKE does
([how sign-in works](docs/design/identity-providers.md)). That cluster will
be your hub.

**1. The resource types**, as a cluster admin. They are
[one file](backend/manifests/crds/portal.kubernetic.com.yaml) of
CustomResourceDefinitions, to review and apply yourself, at the version you
install:

```sh
kubectl apply -f https://raw.githubusercontent.com/kubernetichq/kubernetic/<version>/backend/manifests/crds/portal.kubernetic.com.yaml
```

**2. The OAuth client's secret**, in a Secret:

```sh
kubectl create namespace kubernetic
kubectl create secret generic kubernetic-oidc --namespace kubernetic \
  --from-literal=OIDC_CLIENT_SECRET=<client secret>
```

**3. The Helm chart**, with a `values.yaml`:

```yaml
config:                       # the portal's application.yaml
  auth:
    oidc:
      clientID: 123-abc.apps.googleusercontent.com
      publicURL: https://portal.example.com
      allowedDomains: [example.com]
clientSecret:
  existingSecret: kubernetic-oidc
ingress:                      # or httpRoute, with its parentRefs
  enabled: true
  className: nginx
  tlsSecret: portal-tls
```

```sh
helm install kubernetic oci://ghcr.io/kubernetichq/charts/kubernetic \
  --namespace kubernetic --values values.yaml
```

Then sign in as a cluster admin to register the hub's own cluster, and the
others. To try it out, `--set clientSecret.value=<client secret>` stands in for
step 2 and `existingSecret`. A restart of the portal signs everyone out unless
you set the optional `sessionKey`. Every value is described in the chart's
[`values.yaml`](charts/kubernetic/values.yaml); `helm template` shows all it
creates.

Kubernetes RBAC alone decides what each user sees and does. Access policies,
which choose the portal's screens each group sees, are optional: `kubernetic
install`, from the CLI, creates a starting set, and applies the resource
types too.

#### As a namespace admin

One thing in the chart is cluster-scoped: the ClusterRole, and its binding,
that lets the portal's own ServiceAccount read the registered clusters and
write their status. A cluster admin applies it once, with step 1, after
reviewing it:

```sh
helm template kubernetic oci://ghcr.io/kubernetichq/charts/kubernetic \
  --namespace kubernetic --values values.yaml \
  --show-only templates/clusterrole.yaml > clusterrole.yaml
kubectl apply -f clusterrole.yaml
```

With `rbac.create: false` in `values.yaml`, an admin of the namespace alone
then installs and upgrades the chart.

#### Upgrading

The chart has the portal's version. Apply the new version's resource types as
in step 1, then upgrade the chart:

```sh
helm upgrade kubernetic oci://ghcr.io/kubernetichq/charts/kubernetic \
  --namespace kubernetic --values values.yaml
```

If you use the starting access policies, that version's `kubernetic install`
updates them, leaving any you have edited as they are. Uninstalling the chart
leaves the resource types, and so everything your team made in the portal.

### Updates

Kubernetic checks for a newer version once a day (at start, unless it
checked less than a day ago) and says so in the sidebar, the user menu and
About. The desktop app installs it when you click Update, and restarts: the
file keeps its place and its name, even one that says an older version. Where it
can't be replaced (a folder you can't write to), the app offers the download, and
where a package manager installed it, says to update it there. In a browser, it
links to the release notes. It asks
`https://www.kubernetic.com/desktop/latest.json`, saying only its version,
edition and platform, with no identifier. A check that fails shows nothing.
To check at once, use Kubernetic > Check for Updates… on macOS, or "Check for
updates" in About.
To turn the daily check off, set this in `application.yaml`:

```yaml
updates:
  check: false
```

The Portal edition checks only when its `application.yaml` sets
`updates.check: true`, and tells only those who may use the Studio, who
upgrade it: everyone else sees the version they run, and nothing more.

## Build from source

You need Go, Node.js and pnpm.

```sh
make run          # builds bin/kubernetic, serves http://127.0.0.1:8080
make dev          # backend from source, UI with hot reload on :5173
make demo         # the UI alone, on an in-memory demo backend: no cluster needed
make test         # go vet, go test, UI typecheck
make              # every target
```

How the code is laid out, and the rules it follows, are in
[`CLAUDE.md`](CLAUDE.md); the decisions behind them (access model, identity,
metrics, navigation) in [`docs/design/`](docs/design/README.md).

## Community and support

- **Questions and ideas:** [Discussions](../../discussions), or
  [Discord][discord].
- **Bugs:** [open an issue](../../issues/new/choose).
- **Security:** never in public. See [SECURITY.md](SECURITY.md).

## Contributing

Kubernetic is open source, but not open to unsolicited pull requests: start
with an issue, and send a pull request once a maintainer has agreed to the
change. Every contributor signs the [Contributor License Agreement](CLA.md).
See [Contributing](CONTRIBUTING.md).

## License

Kubernetic is open core, in one repository:

- Everything outside the `ee/` directories is licensed under the
  [Apache License, Version 2.0](LICENSE).
- The paid features, under [`ee/`](ee/), [`backend/ee/`](backend/ee/) and
  `ui/src/ee/`, are source-available
  under the [Kubernetic Enterprise Edition (EE) License](ee/LICENSE). You may
  read it, and change and test it to work on Kubernetic itself. Running it is
  free in the Desktop edition and in local mode, and in a Portal installation
  of up to 2 clusters (the hub's own, dev and staging included) that doesn't
  use the features a license key unlocks. Each installation has its own 2
  free clusters. Beyond that, it needs a subscription, or a trial key to
  evaluate it.

The image and the binaries include the `ee/` code. Without a license key it
runs as the free edition. A Portal installation reaches clusters other than
its hub through `ee/` (`backend/ee/remote`), which applies the free allowance.

[website]: https://www.kubernetic.com
[changelog]: https://www.kubernetic.com/changelog
[discord]: https://discord.gg/rwMKFKtCv4
