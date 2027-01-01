# Design docs

Decisions about how Kubernetic (`kubernetic`; `idp` in code
identifiers) is built. Each doc has a status:
**Accepted** decisions are reflected in `CLAUDE.md` and should be followed;
**Proposed** ones are the current recommendation, not yet committed to.

| Doc | Status | Covers |
|---|---|---|
| [Access model](access-model.md) | Accepted | How the hub reaches clusters without holding credentials that act for users |
| [Identity providers](identity-providers.md) | Google accepted; others proposed | Signing users in (`auth.mode: oidc`), sessions, and how each IdP's tokens reach each kind of cluster |
| [Navigation profiles](navigation-profiles.md) | Accepted | Per-role sidebar layouts (`Profile` CRD), who gets them, and why membership comes from IdP groups |
| [Port forwarding](port-forwarding.md) | Local accepted; cluster proposed | `kubectl port-forward` from an object's actions: built run locally; in the hub, HTTP through an origin per forward, TCP through the CLI |
| [Metrics](metrics.md) | Service and OpenShift Route accepted; tenancy proposed | Where a cluster's PromQL is asked (`Cluster.spec.metrics`): a Service through the service proxy, or OpenShift's querier at its Route with the user's credentials |
| [Built-ins](built-ins.md) | Accepted | The Pages, views, forms, Profiles and Themes the IDP serves itself; customizing and resetting them on the hub |
| [MCP](mcp.md) | Proposed | Agents working through the portal as the user: Pages, Views and Forms as their vocabulary, reading, Studio, and actions only as approved plans |
| [Status in Views](view-status.md) | Proposed | How a View says its type's status, `observedGeneration` for every type, and where CEL comes in (`expression`) beside templates and conditions |
| [Product and editions](product.md) | Accepted | One product in two editions, Desktop and Portal; in-cluster with a local mode |
