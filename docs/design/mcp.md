# MCP

**Status:** Proposed, not built.

The portal serves the [Model Context Protocol](https://modelcontextprotocol.io)
so that a user's own agent (Claude Code, Cursor, any MCP client) works with
their clusters through the portal, as them. It is opt-in: off unless
configured.

## Why the portal and not kubectl

An agent with a kubeconfig already has kubectl. What it lacks is what an
organization's infrastructure means and what anyone may safely do with it.
The portal holds exactly that, written by the platform team as CRs:

- **A Form is a typed tool.** Its fields (`name`, `type`, `required`,
  `default`, `options`, `pattern`, `min`/`max`, `help`) are an input schema.
  "Create a preview environment" or "request database access" becomes a tool
  with the parameters the platform team chose, not YAML the agent guesses.
- **A View is what a type means.** Which columns matter, what its status is,
  which actions are safe, how it relates to others (`topology`).
- **A Page is a domain question already answered.** "Payments overview" is
  these clusters, these workloads, these metrics. Asked how payments is doing,
  the agent opens it rather than inventing queries.
- **A Profile says who works with what.** The Pages a group's sidebar shows
  are where its agent starts.

So each organization's Pages, Views and Forms are its own vocabulary for
agents. The objects stay YAML in the customer's hub and git, readable and
portable: no lock-in. What is the portal's is the engine that turns them
into tools, plans and confirmations.

## Transports

- **Local mode and the desktop app: stdio.** `kubernetic mcp` runs as
  an MCP server on stdin/stdout with the user's kubeconfig and local store,
  as `serve` does (`claude mcp add portal -- kubernetic mcp`). Only
  the client that started it reaches it, so it needs no port and no local
  token. It reads the same `application.yaml` and defaults.
- **Cluster mode: Streamable HTTP on the hub, `/api/mcp`,** with the MCP
  authorization spec (OAuth 2.1). The client signs the user in through the
  hub's own Google flow and gets a hub token bound to the server-side
  session, as the cookie is. Behind it the hub forwards the user's own IdP
  token to each cluster, as for every request. No new identity: the hub still
  never asserts one, and never acts as its ServiceAccount for a user. Ending
  the session (sign-out, `allowedDomains`) ends the MCP token with it.

## Three levels

`mcp.tools` names which are on. Each only narrows what RBAC allows; none
grants anything.

### 1. `read` (on whenever MCP is)

- `list` and `get` through Views: rows as the portal prints them (`$cells`,
  `$usage`, the View's columns), not raw JSON. Fewer tokens, already
  organised. `get` returns the object with its Summary and Conditions.
- `topology`: what manages an object and what it manages, as its Topology tab.
- Events, logs (bounded: a tail, never a follow), and PromQL through the
  `Cluster`'s Prometheus (`lib/promql.ts`'s shapes and the page's own
  `timeseries` queries).
- Fleet search across the clusters a pattern matches, which kubectl can't do.
  Fan-out is per user, as everywhere: results are capped, and metadata only
  where the rows suffice.
- Pages and their widgets, resolved: a Page read through MCP returns what
  its widgets show (tables' rows, stats' values), templated with the scope
  the agent passes (`cluster`, `namespace`).
- **Secrets by their metadata only, always.** MCP reads through the same
  paths as every other screen (`metadataOnly`, `getPath`), and never reaches
  the two that read values (`wholeRef`: the YAML tab and an edit). A Secret's
  values can't end up in a prompt.

### 2. `studio`: Pages, Views, Forms, Profiles, Themes

"Make a page listing failing pods with their events" is the most valuable
thing an agent does here, and the least dangerous: these objects live on the
hub or in the local store, never in a workload cluster, and every built-in
resets to its original.

- Writes save as Studio does: creating, changing an original into a
  customized copy, `resourceVersion` conflicts as 409.
- Each write is validated against the CRD's schema first (the local store
  doesn't validate today; this needs it) and answers 422 with the schema's
  message, so the agent can fix it.
- Each answer carries a link to the object in Studio (`/studio/<page>`) for
  the user to see it rendered.

### 3. `actions`: changes to clusters, only as declared

The agent changes a workload cluster only through what the platform team
declared: a View's actions and Forms. Never a raw create, patch or delete:
that is kubectl with fewer safeguards, and the agent has kubectl already.

- `plan_action(cluster, object, action, inputs)` and `plan_form(form, values)`
  return the plan: the exact patch or objects, as "Show changes" does
  (`lib/actionPlan.ts`, `{{now}}` resolved), and a `planId`.
- `run(planId)` runs that plan and nothing else. Plans are kept briefly in
  memory, bound to the session that made them; an expired or foreign one is
  refused.
- **The user approves every plan.** With MCP elicitation, the client asks
  them and `run` proceeds only on their yes. Where the client doesn't
  support it, the plan carries a link that opens it in the portal for the
  user to confirm there. An agent never confirms its own plan.
- Every limit of actions holds: `actions.create`'s kinds, the object's own
  namespace, never RBAC objects, Secrets or ServiceAccounts.

## GitOps pull requests

An object Flux or Argo CD manages is changed in git, never patched in the
cluster: a patch is reverted at the next reconcile. So for such an object
the agent's change is a pull request, and the organization's review, CI and
GitOps controller are its approval.

- **`source(cluster, object)` (part of `read`)** returns where the object
  comes from: the repository, branch and path, and the file or HelmRelease
  values that produce it, read along the chain Topology already walks (the
  object, the Kustomization or HelmRelease that labels it, its `spec.path`
  and `sourceRef`, the GitRepository's URL and ref; an Argo CD Application's
  `source`). It can carry a proposed change as a diff, as a plan does. This
  is what neither git nor kubectl can tell an agent.
- **Locally, the user's own agent opens the pull request**, from its own
  checkout with its own `git` and `gh`. The portal holds no git credentials
  in local mode.
- **On the hub, the assistant opens it as the user**, with the user's own
  GitHub token: a GitHub App's user access token, authorized once by the
  user and kept in the server-side session beside the IdP tokens. The pull
  request is the user's, under their repository permissions and branch
  protection. Never an organization-wide bot token: it would open pull
  requests where the user can't. `serve` still holds no token of its own.
- The user approves the pull request's diff before it is opened, as any
  plan. The organization's policy names the repositories and paths the
  assistant may open pull requests on, and the audit log records each.

## The tools an agent sees

Built per user, from what their Profile and RBAC show, and announced again
(`notifications/tools/list_changed`) as the platform team edits objects.

- **Forms and actions are tools**, one each, their input schema from their
  fields. A Form's tool is named after it, an action's after its View and
  name.
- **Pages and Views are resources**, found through a `search` tool rather
  than one tool each: agents choose worse among hundreds of tools.
- A small fixed set besides: `list`, `get`, `topology`, `logs`, `events`,
  `query`, `search`, `source`, and Studio's `save` and `reset` when `studio` is on.

**Descriptions are written for agents too.** A Page's, Form's, widget's and
column's `description` and a field's `help` are what the agent reads to pick
a tool and fill it. Views and actions have none yet: add `description` to
`ViewSpec` and `ActionSpec`. Studio shows how an object reads to an agent
(its tool's name, description and schema) and points out what has none.

## Configuration

```yaml
mcp:
  enabled: true              # off when absent: the embedded defaults have no mcp
  tools: [read, studio, actions]
```

In cluster mode the organization's agent policy narrows it further by group,
cluster and namespace, and the audit log records each tool call and each
approved plan (both paid, see below).

## Licensing

| | Local mode / desktop | Cluster mode (hub) |
|---|---|---|
| MCP server (the user's own agent) | Free | Paid (`ee/`) |
| The assistant in the app | Free, the user's own key | Paid, an org-wide provider |
| Pull requests to GitOps repos | The user's own agent | Paid, the assistant as the user |
| Agent policy, audit, usage limits | n/a | Paid |

Building the vocabulary is free: the desktop app and Studio. Sharing it with
an organization's agents, governed and audited, is the hub's. See
[Licensing](licensing.md).

## Order

1. `kubernetic mcp` over stdio with `read`, in local mode.
2. Forms as tools, `plan_form`/`run` with elicitation; then actions.
3. `studio`, with schema validation in the local store and the hub.
4. `description` on Views and actions, and Studio's view of an object as an
   agent reads it.
5. `source`, in local mode.
6. Cluster mode: `/api/mcp`, OAuth through the hub's sign-in, in `ee/`.
7. The hub's assistant, then its pull requests through the user's GitHub
   token, in `ee/`.
