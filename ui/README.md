# Kubernetic — UI

Kubernetic is one portal for every Kubernetes resource, on every cluster.
(In the code it is `idp`, for Internal Developer Portal, not Platform or
identity provider.) **Everything is a
Kubernetes resource**: the fleet, the workloads, third-party CRs like Argo CD
Applications — and the portal's own screens, lists, actions, forms and
permissions.

This package is the frontend. The Go backend in [`../backend`](../backend)
embeds its build; Storybook and the demo mode run it on an in-memory fake.

```sh
pnpm install
pnpm storybook        # http://localhost:6006, on the fake
pnpm dev:demo         # the app on the fake, http://localhost:5173
pnpm dev              # the app on the real backend (make dev-backend), proxied from :5173
pnpm build            # the standalone app, without the fake, into dist/
pnpm typecheck
```

From the repository root, `make run` builds everything and serves the app with
your `~/.kube/config` on http://127.0.0.1:8080 (API docs at `/docs`).
`make desktop` builds the same as an app with a window of its own (macOS:
`bin/Kubernetic.app`), which answers only its own window: `serve
--token` does the same from the CLI, letting in only the browser that opens the
link it prints (under `make dev`, that link on :5173). Run `make install-hub`
once first to put the IDP's CRDs and seed on the cluster.

Start with **App › Overview**. Switch persona from the user menu (bottom of
the sidebar) or the Storybook toolbar; navigation, data and actions all follow
the persona's AccessPolicies.

## The model

The IDP defines itself with CRDs in `portal.kubernetic.com/v1alpha1`, stored on the
hub cluster (`mgmt-eu-west`). Seed manifests are plain YAML in
[`src/seed/`](src/seed):

| Kind | What it drives | Seed file |
|---|---|---|
| `Cluster` | The fleet: one per connected cluster | generated |
| `Page` | A screen: sidebar entry + a 12-column grid of widgets bound to queries | `pages.yaml` |
| `View` | How a type is listed, what its detail page summarises, which actions it offers | `views.yaml` |
| `Form` | A golden-path form that renders one or more manifests | `forms.yaml` |
| `AccessPolicy` | Who can do what on which clusters/namespaces, and which Pages they see | `access-policies.yaml` |
| `Profile` | A role's sidebar: its sections and the Pages in each | `profiles.yaml` |
| `Theme` | The portal's colors | `themes.yaml` |

`pages.yaml`, `views.yaml` and `forms.yaml` hold only what is about Kubernetes'
own types and the portal's. Everything an integration adds (Argo CD, KEDA,
Velero…) is in one file of its own,
`integrations/<category>/<name>.yaml`: its Pages, Views and Forms together. The
categories are `autoscaling`, `data`, `delivery`,
`networking`, `observability`, `platform`, `security`, `storage`;
they only sort the files. Every YAML file in the folder is picked up, so a new
integration is a new file, listed nowhere; only the sidebar's `profiles.yaml`
and `access-policies.yaml` name its Page, for the roles that get it.

Only five screens are code, and they are all generic: the Page renderer
(`/p/:page`), a list and a detail view for *any* resource type in any cluster
(`/r/...`), the form runner (`/create/:form`), the cluster API explorer
(`/explore/:cluster`) and the Studio (`/studio/:page`). Every other screen is a
Page CR — including the Studio index and the Access overview.

### Pages and widgets

Widgets: `stat`, `table`, `chart`, `cards`, `filter`, `markdown`, `form`,
`detail`. Data widgets take a query:

```yaml
query:
  cluster: "{{widgets.cluster.value}}"   # a name, a glob (prod-*), or * to fan out
  group: apps
  version: v1
  resource: deployments
  namespace: "{{widgets.namespace.value ?? ''}}"
  where: [{ path: $status, op: neq, value: Available }]
```

Widgets publish state that others bind to:
`{{widgets.<id>.value}}` for filters, `{{widgets.<id>.selectedRow}}` for
tables with `rowClick: select`. A widget whose bindings are unresolved waits and
says why. With `rowClick: details`, clicking a row instead slides the object's
detail page in from the right, publishing nothing.

Stats and charts with `selectable: true` are click-to-filter: a stat publishes
its `where`, a chart publishes `groupBy == <clicked group>`. Tables and cards
opt in with `filterBy: [<widget ids>]`; active filters combine, show as
removable chips, and clear on a second click. (A chart's selection is also
`{{widgets.<id>.value}}`, and a `where` condition marked `optional: true` is
skipped while its value is empty, for hand-written bindings.)

Paths support `a.b[0]`, `labels["app.kubernetes.io/name"]`,
`conditions[type=Ready].status`, and the virtual `$status` (kubectl's status
word) and `$cluster`.

### Studio

`/studio/:page` edits a Page visually: palette, live canvas (widgets keep
showing real data; drag to reorder), inspector for every widget property
including query, columns, bindings and row actions, and a YAML mode. Saving
writes the Page CR back to the hub; it needs an AccessPolicy with
`ui.studio: true`.

## The fake backend

[`src/api/fake/server.ts`](src/api/fake/server.ts) behaves like the real one
would: multi-cluster fan-out with partial results, AccessPolicy enforcement
(403s, per-namespace filtering), validation (422), conflicts (409), and small
controllers — scaling creates pods that go `ContainerCreating → Running`,
restart rolls a new ReplicaSet, deleting a pod gets it replaced, Argo CD sync
settles to `Synced`.

The seeded fleet ([`seed/fleet.ts`](src/api/fake/seed/fleet.ts)) has six clusters
with deliberate problems: a crash-looping worker in staging, an image that does
not exist in dev, an unschedulable pod and a NotReady node in `prod-us-east-1`,
a volume that can't be provisioned, a failing certificate, and an unreachable
edge cluster.

Stories tune it with parameters: `fakeBackend: { latency: Infinity }` for loading
states, `fakeBackend: { fail: {...} }` for errors, `persona: "sam"` for
permissions.

[`src/api/client.ts`](src/api/client.ts) is the seam: each function documents the
endpoint it stands for, and `setBackend` plugs in the fake or the HTTP client
([`src/api/http.ts`](src/api/http.ts)). Nothing above it knows which.

## Layout

```
src/api/            types, IDP CRD types, client, query keys, hooks, fake backend
src/lib/            paths, templates, access evaluation, routing, status words
src/components/     atoms → molecules → organisms (widgets, studio) → templates
src/pages/          route-level screens
src/routes.tsx      the route table (react-router data mode)
src/app/            providers, session, the App used by the full-app stories
```
