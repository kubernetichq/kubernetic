# Kubernetic

One portal for every Kubernetes resource, on every cluster.

Kubernetic is Kubernetes-native: its own screens, lists, actions, forms and
permissions are Kubernetes resources too (`Page`, `View`, `Form`,
`AccessPolicy`, `Profile`, `Cluster`, `Theme` in `portal.kubernetic.com`),
and every request runs as the user who makes it, so Kubernetes RBAC is the
only thing that decides what they may do.

It comes in two editions, one binary:

- **Desktop edition**: the app, run locally with your own kubeconfig, every
  context a cluster. Free.
- **Portal edition**: an installation on a cluster (the hub), shared by a team
  that signs in with their identity provider. Free up to 2 clusters; the
  Premium tier with a license key.

## Quick start

Run locally against your kubeconfig, no config file needed:

```sh
make run          # builds bin/kubernetic, serves http://127.0.0.1:8080
```

For development:

```sh
make dev          # backend from source, UI with hot reload on :5173
make demo         # the UI alone, on an in-memory fake backend
make test         # go vet, go test, UI typecheck
make              # every target
```

The design decisions (access model, licensing, metrics, navigation) are in
[`docs/design/`](docs/design/README.md).

## License

Kubernetic is open core, in one repository:

- Everything outside the `ee/` directories is licensed under the
  [Apache License, Version 2.0](LICENSE).
- The paid features, under [`ee/`](ee/) and `ui/src/ee/`, are source-available
  under the [Kubernetic Enterprise Edition (EE) License](ee/LICENSE). You may
  read it, and change and test it to work on Kubernetic itself. Running it is
  free in the Desktop edition and in local mode, and in a Portal installation
  of up to 2 clusters (the hub's own, dev and staging included) that doesn't use the features
  a license key unlocks. Beyond that, it needs a subscription, or a trial key
  to evaluate it.

Contributions are welcome under the [Contributor License Agreement](CLA.md):
see [Contributing](CONTRIBUTING.md).

The image and the binaries include the `ee/` code. Without a license key it
runs as the free edition. See [Licensing](docs/design/licensing.md) for what
is free and what is paid.
