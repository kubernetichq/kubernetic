# Contributing to Kubernetic

Thank you for helping. Kubernetic is open source, made by a small team, and
our time to review is what limits us most. So we work this way:

- **Issues are welcome, always.** A bug report with steps to reproduce it, or
  a problem you'd like Kubernetic to solve, helps us more than anything. Use
  the [templates](../../issues/new/choose).
- **Questions and ideas** go to [Discussions](../../discussions) first.
- **Pull requests come after an issue.** Open an issue, or comment on one,
  and say what you'd change. Send the pull request once a maintainer has
  agreed to the change there. We may also invite one on an issue.
- **We close pull requests that arrive without that,** unread. That includes
  small ones: a typo is quicker for us to fix from an issue than to review.
- **Security vulnerabilities are never reported in public.** See
  [SECURITY.md](SECURITY.md).

## AI-generated contributions

Use whatever tools you like, but you are the author of what you send. Before
you open a pull request, you have read every line, tested it, and can
explain why it is the way it is. We close pull requests, and issues, that
read as generated and unchecked: plausible code no one ran, fixes for
problems no one saw, or descriptions longer than the change.

## Contributor License Agreement

Before a pull request can be merged, each of its authors signs the
[Contributor License Agreement](CLA.md), once for all their contributions. On
your first pull request the CLA bot comments with a link to it; you sign by
posting:

```
I have read the CLA Document and I hereby sign the CLA
```

The check turns green, and stays so for your later pull requests. Comment
`recheck` to run it again.

You keep the copyright in your work. The CLA lets Harbur Cloud Solutions S.L.
distribute it under the project's licenses, Apache-2.0 for the core and the
[EE License](ee/LICENSE) for `ee/`, and change those licenses later if it
needs to.

If you contribute as part of your job, make sure your employer allows it: by
signing, you say that you may grant these rights for them too.

## Making a change

```sh
make dev     # backend from source, UI with hot reload on :5173
make demo    # the UI alone, on an in-memory demo backend
make test    # go vet, go test, UI typecheck
```

`CLAUDE.md` describes how the code is laid out and the rules it follows, and
`docs/design/` the decisions behind them. Read the relevant design doc before
changing auth, `Cluster` or `AccessPolicy` semantics, or `ee/`.

Keep a pull request to one change, say in its description what changed and
why, and how you tested it. `make test` must pass, and so must
`pnpm build-storybook` in `ui/` if you changed the UI.

If users will notice the change, add a line for it to
[`CHANGELOG.md`](CHANGELOG.md), under "Unreleased", in the heading it belongs
to (Added, Changed, Deprecated, Removed, Fixed or Security). Write it for
someone using Kubernetic: what they see or can do now, not how the code
does it. Refactors, tests and dependency updates get none. Releasing moves
what is under "Unreleased" under the new version, and that section is the
version's release notes.
