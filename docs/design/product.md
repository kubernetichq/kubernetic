# Product and editions

**Status:** Accepted.

## One product: Kubernetic

The product is Kubernetic and nothing more: not "Kubernetic Portal", and not a
separate product beside the desktop client. "The Kubernetes-native developer
portal" says what it is (for your desktop or your whole team); it's no part
of the name, and it is never abbreviated. It comes in two editions:

- **The Desktop edition**: the app, run locally, for one person with their own
  kubeconfig. It is free and open source.
- **The Portal edition**: any installation on a cluster (the hub), run by a
  platform team for an organization. It comes in two tiers, Free and Premium.

"Portal" names an edition, never the product.

- **One version line:** the desktop app is the same binary, run locally. It
  replaces Kubernetic.app 4.x in place, and one `v*` tag versions everything,
  from v5.0.0.
- **Open core, one repository:** everything outside `ee/`, `backend/ee/` and `ui/src/ee/` is
  Apache-2.0. Premium's features live in `ee/`, under the
  [`ee/LICENSE`](../../ee/LICENSE), and a license key unlocks them. The image
  and the binaries include them; without a key they run as the Free tier.

## Deployment: in-cluster, with a local mode

The portal is for teams: a platform team writes `Page`, `View`, `Form` and
`AccessPolicy` objects, and developers use them. It must still be easy to try
alone, before anyone installs anything in a cluster.

- **In-cluster, the hub.** A single Go binary with the UI embedded, deployed
  with Helm or Flux. Users sign in through the organization's identity
  provider.
- **The same binary runs locally.** `kubernetic serve` (or the desktop app)
  uses the kubeconfig and needs no hub and no install. It's how people try the
  portal, and how platform engineers write Pages in Studio before committing
  them to git.
- Local mode is cheap because of the [access model](access-model.md): it's the
  same pass-through, with credentials coming from the kubeconfig.
- **Self-hosted only.** The portal sits in the request path to every cluster,
  so it runs where the organization runs it, with readable source. Nothing is
  hosted by the vendor.
