# Product and packaging

**Status:** Proposed. Validate with design partners before building the Go
backend (see the last section).

## Deployment: in-cluster is the product, with a local mode

This product only makes sense for teams. A platform team writes `Page`,
`Form` and `AccessPolicy` objects, and developers use them. A desktop
app for one person has nobody to write pages for.

The product must still be easy to try. Installing a closed-source tool with
cluster access means a security review and procurement before anyone sees
value. A tool one person can try in five minutes gets adopted.

- **In-cluster is the product.** A single Go binary with the UI embedded,
  deployed with Helm or Flux.
- **The same binary runs locally.** `kubernetic serve` uses the kubeconfig
  and opens the browser. It's not a separate Electron app. It's how people try
  the product, and how platform engineers write pages in Studio before
  committing them to git. Headlamp works this way.
- Local mode is cheap because of the [access model](access-model.md): it's the
  same pass-through, with credentials coming from the kubeconfig.

## A new product under the Kubernetic brand

The IDP is a separate product, not a major version of Kubernetic.

- **Different buyer:** a desktop client is used by individual developers. The
  IDP is adopted by a platform team.
- **Different category:** a Kubernetes client competes with Lens, k9s and
  Headlamp. An IDP competes with Backstage, Port and Cortex. Shipped as
  "Kubernetic 3", it would be judged as a better Lens, and existing users
  would get an upgrade they didn't ask for.
- **Reuse what exists:** the name (the product is Kubernetic and nothing more:
  an internal developer portal, not a platform), the domain and the community.
- Later, the desktop app could become a client for the hub: open a cluster and
  see that team's pages.

## Commercial model: open core, yearly license for the paid part

| Model | Fit |
|---|---|
| Desktop yearly subscription | Suits an individual tool, not a team product |
| Desktop one-time payment | No: a server product has ongoing costs (new Kubernetes versions, CVEs) |
| Closed in-cluster with a trial | Security review and procurement come before anyone sees value |
| **Open core, self-hosted** | **Recommended** |
| Hosted SaaS hub | Maybe later. Customers must trust the vendor with the path into their clusters |

- Readable source gets through the security review, which matters most for a
  tool in the request path to every cluster.
- Platform engineers find tools through GitHub, Helm charts and the CNCF
  landscape.
- The free and paid split, and how licenses work, are in
  [Licensing](licensing.md).

**Pricing:** a flat yearly tier per organization (up to N clusters), with
Enterprise priced by conversation. Not per user: users can't be metered on a
self-hosted install, and per-user pricing makes teams ration seats.

## Before building the backend

The Storybook build is already a convincing demo. Put it online and get 3–5
platform teams to say they'd run it and what they'd pay for. Confirm that
people will pay before building the Go backend.
