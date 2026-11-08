# Contributing to Kubernetic

Thank you for helping. Issues and pull requests are welcome.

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
make test    # go vet, go test, UI typecheck
```

`CLAUDE.md` describes how the code is laid out and the rules it follows, and
`docs/design/` the decisions behind them. Read the relevant design doc before
changing auth, `Cluster` or `AccessPolicy` semantics, or `ee/`.
