# Built-ins

**Status:** Accepted (implemented in `backend/internal/app/builtins.go` and the fake backend).

## Goal

The first run should show a complete IDP: every Page, list view, form,
Profile and Theme, on the user's own clusters, with nothing installed on any
of them. Installing should only be needed to change things, and anything
that ships should be changeable.

Until now, the IDP's screens only existed once `kubernetic install` had
created them on the hub. Five of them (the Studio, Access and Profiles pages,
the page and profile forms) were immutable, behind a ValidatingAdmissionPolicy,
so no edit could lock admins out.

## Decision

**The IDP serves its built-ins itself.** Every Page, View,
Form, Profile and Theme in the seed is embedded in the binary and
served on the hub as if the hub held it. The hub's own objects come first:

- **A hub object with a built-in's type and name replaces it.** It is a
  *customization*. The API tags it `$builtIn: customized`, and the one the IDP
  serves `$builtIn: original`. Objects that aren't built-ins carry no tag.
- **Changing an original creates the customization.** An update or patch of
  an original the hub doesn't hold creates the hub's copy, so the Studio, the
  YAML editor, forms and actions work on built-ins as on anything else. It
  takes RBAC `create` on the type.
- **Deleting a customization resets it.** The original comes back, and a
  watch reports it as `MODIFIED`, since the object never went away.
- **Originals can't be deleted** (405). To hide a built-in Page, leave it out
  of the Profiles and AccessPolicies.
- **A 404 is where built-ins show, never a 403.** They fill in what the hub
  doesn't have: when the type isn't installed, or an object isn't there. When
  RBAC refuses a list or get, the refusal stands.
- **Built-ins upgrade with the binary.** Nothing needs migrating: a new
  version serves its own originals, and customizations stay as they are.

While the hub has none of its own, two more things stand in, so the first run
isn't empty:

- **The hub's `Cluster`**, while the hub doesn't serve the `Cluster` type.
- **Open access**, while the hub has no AccessPolicies at all.
  `GET /api/whoami` answers `unconfigured: true`, and the UI hides no page,
  action or Studio and offers every Profile. This grants nothing: Kubernetes
  RBAC answers every request as always. Once any AccessPolicy exists, users no
  policy names see nothing, as before.

Before an install, the hub serves none of the IDP's types. The IDP adds them to
the hub's discovery, lists answer at no resourceVersion, and their watches wait
until the types appear, then end with a 410 so the UI lists again. Saving a
change then fails with a 404 that says to run `kubernetic install`.

### Install

`kubernetic install` applies the CRDs and creates the seed that is the
org's own: its AccessPolicies (making the installer a platform admin). It
creates no built-ins, and doesn't register the hub: once the hub serves
Clusters and holds none, the UI's onboarding (`/welcome`) has an admin create
the hub's `Cluster` as themselves, with its monitoring chosen from what they
ask the IDP to discover. Hubs installed before keep the `Cluster` they have.
The Helm chart runs it after each install and upgrade (`--in-cluster`, with
`install.admin` as the platform admin).

### Run locally

In kubeconfig mode nothing is installed anywhere and no cluster is the hub. A
local store (`store.path`, by default `~/.kubernetic/store`) takes the hub's
place: one YAML file an object, under the built-ins exactly as a hub's objects
are, so customizing a built-in writes a file and deleting it resets. Every
context of the kubeconfig is a `Cluster` of its name with no file; editing one
writes its file, and deleting that brings the context's back; a file whose
context is gone is no `Cluster` until the context is back. The store's folder
is read again every 2s, so a file edited by hand shows at once. Their status is
what the status controller, in the same process, last found, kept in memory.
The store can also show what shared deployments hold: `store.hubs` names
kubeconfig contexts that are a hub, and their Pages, Views,
Forms, Profiles and Themes are the store's defaults, as the contexts'
`Cluster`s are. They are read as you, every 30s, and the first hub wins a name
two have. Saving one writes a file in its place, never the hub, and deleting
that brings the hub's back. The built-ins stay under all of them.
There is no onboarding, and `install` is only for the hub of a shared
deployment. On a hub an older version installed,
it removes the copies of built-ins nobody edited,
which would otherwise hide newer originals. Edited copies stay as
customizations, unless `--replace` is given.

## Why not keep immutable built-ins

The admission policy protected five objects by making them unchangeable. A
reset does the same job without the restriction. A broken customization of the
Studio or the Profiles page is deleted from the Page list (a coded screen) or
with kubectl, and the original is back. Anything can be customized, and nothing
customized can lock anyone out for good.

## Options considered

| Option | Verdict |
|---|---|
| Serve built-ins from the backend, hub objects replace them by name | **Chosen** |
| Merge built-ins in the UI | Rejected: every client would need the seed, and the standalone bundle must not carry the fake's data |
| Keep installing the seed, just earlier (on first start) | Rejected: needs write access to the hub before anyone asked for it, and upgrades fight edits |
| Field-level overlays (a patch on top of the original) | Rejected for now: a whole-object replacement is plain Kubernetes, and diffs against the original can come later in the Studio |

## Later

- Show what a customization changed against its original, and warn when the
  original moved on since.
- Status for the stand-in hub `Cluster` (its controller only writes to real ones).
