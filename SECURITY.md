# Security policy

Kubernetic sits in the path between people and their clusters, so we take
reports about it seriously and thank everyone who sends one.

## Reporting a vulnerability

**Please don't open a public issue, discussion or pull request for a
vulnerability.** Report it privately, in either of two ways:

- **GitHub:** the repository's **Security and quality** tab, then **Report a
  vulnerability**
  ([straight to the form](https://github.com/kubernetichq/kubernetic/security/advisories/new)).
  This is the one we prefer: the report, our discussion and
  the fix stay together, and we can credit you in the advisory.
- **Email:** [security@kubernetic.com](mailto:security@kubernetic.com).

Say what you found and how to reproduce it: the version (`kubernetic version`,
or the user menu at the bottom of the sidebar), the edition (Desktop, or a Portal
installation and its `auth.mode`), the steps, and what an attacker gains.

## What happens next

- We acknowledge your report within **3 working days**.
- We confirm the problem, or explain why we don't see one, within
  **10 working days**, and keep you updated until it's fixed.
- We fix it in a new release and publish a GitHub security advisory, crediting
  you unless you'd rather we didn't.

Please give us until the fix is released, or 90 days from your report,
whichever comes first, before you disclose it publicly. If you need longer or
shorter, say so and we'll agree on a date.

## Supported versions

Fixes go into the latest release. Upgrade to it to get them: the desktop app
and the image move forward together, under one version.

Kubernetic.app 4.x, the former Electron app, gets no fixes: the current
desktop app replaces it in place.

## Scope

What we most want to hear about is anything that breaks
[the access model](docs/design/access-model.md), the promise that the portal
holds no credentials that act for its users and that Kubernetes RBAC alone
decides what each user may do. For example:

- a user doing or seeing in a cluster what their own RBAC doesn't allow;
- a user's token, session or kubeconfig credential reaching another user, the
  browser's JavaScript, a log, or another cluster;
- another website, or another process on the same machine, reaching the
  desktop app or `kubernetic serve` run locally;
- a Page, View or Form someone else wrote running an action without its
  confirmation, or doing more than the confirmation showed;
- a Secret's values shown anywhere but its YAML tab and an edit.

Not in scope: what someone may already do with the RBAC they're granted,
vulnerabilities in Kubernetes itself or in a dependency that Kubernetic
doesn't make reachable (report those upstream), and reports from automated
scanners without a way to exploit them.
