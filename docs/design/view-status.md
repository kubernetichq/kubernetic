# Status in Views, and expressions

**Status:** Proposed. Nothing here is built.

Two questions, answered together because the first is where the second comes
up:

1. How does a View say what its type's status is, so that no type needs code?
2. When what Pages, Views and Forms are written in can't say something, does
   it grow, or do they take a language that exists, such as
   [CEL](https://cel.dev)?

## In short

- **Check `observedGeneration` for every type first.** It is a small change on
  its own, and needs neither of the rest.
- **A View gets `status`**: a list of rules, the first that matches giving the
  word and its color. Most are conditions, as everywhere (`when`).
- **CEL comes in under one key, `expression`**, for the rules conditions can't
  say. It never goes inside `{{ }}`, nor in a key that takes something else.
- **What there is stays, and stops growing:** `{{ }}`, `where` and the
  topology's words get no new operator or syntax.

## Status today

`$status` is the one word a table's badge, a filter, a stat, a chart or a
topology's node shows. `displayStatus` (`ui/src/lib/k8s.ts`) works it out:

1. Rules for the types it knows, by kind and group: over 500 lines with their
   helpers, and more with most integrations.
2. For any other type, the conventions: `status.phase`,
   `status.health.status`, `spec.suspend`, the `Synced`, `Ready`, `Healthy`
   and `Established` conditions.

The word's color is apart from it (`ui/src/lib/status.ts`): one list of words
for every type, sorted into good, info, warning and critical. A new type's words are added there
too, and a word can mean only one thing, whatever the type. A `status` column
can override it (`intents`), one column at a time.

So a type is described in YAML but for its status. Whoever writes a View for a
CRD of their own gets the conventions, or nothing.

### Why every tool has rules of its own

Kubernetes has conventions for this, not an API: `status.conditions`, often
summed up in `Ready`, and `status.observedGeneration`, the `generation` the
controller last acted on.
[kstatus](https://github.com/kubernetes-sigs/cli-utils/blob/master/pkg/kstatus/README.md)
reads them, with rules for the built-in types. They only go so far:

- Only a type's controller knows what healthy means for it.
- It depends on who asks. A Deployment halfway through a rollout serves its
  users, and a pipeline waiting for it isn't done.
- Conventions are optional, and many types came before them.

So tools that need more take rules per type:

| Tool | For | Language |
|---|---|---|
| Flux | [Custom health checks](https://fluxcd.io/flux/cheatsheets/cel-healthchecks/) (`healthCheckExprs`: `inProgress`, `failed`, `current`) | CEL |
| Argo CD | [Custom health checks](https://argo-cd.readthedocs.io/en/stable/operator-manual/health/) | Lua, its standard libraries off by default |
| Argo CD | [Notification triggers](https://argo-cd.readthedocs.io/en/stable/operator-manual/notifications/triggers/) | `expr` |
| Kubernetes | [Validation rules](https://kubernetes.io/docs/reference/using-api/cel/) of CRDs, admission policies | CEL |

Flux's is the closest to what a View needs, though it says one of three states
where a View says any word.

## What we write in today

Three small languages, each with its place:

| What | Example | Read by |
|---|---|---|
| A path | `status.conditions[type=Ready].status` | `lib/path.ts`, `lib/quantity.ts` (`[*]`) |
| Conditions, all of which hold | `[{ path: spec.paused, op: eq, value: "true" }]` | `lib/where.ts` |
| A template | `{{status.phase ?? 'Pending'}}` | `lib/template.ts` |

None can run forever: the only loop, `$each`, goes over a list that is there,
and nothing calls itself. The risk isn't a Turing-complete YAML. It is a
language that grows by one exception at a time: `path + 1` exists for three
templates, and conditions are said in `where`, `cases` and `$when`. The files
that read them changed in nine commits from 26 to 29 December 2026, mostly for
new integrations.

**For what they are used for, they are right.** Of the 4,635 placeholders in
the seed, 81% are a path alone, and all the others but three only add `??`. In
CEL, `spec.replicas ?? 1` is `spec.?replicas.orValue(1)`. That they say so
little is also what lets the code read them, not only run them:

- **Forms run backwards.** Editing an object reads the fields' values out of it
  through the same templates that made it (`lib/formValues.ts`). An expression
  can't be inverted in general.
- **Lists come by metadata alone** when nothing that shows them reads more
  (`lib/slim.ts`), which is told from the paths.
- **The Studio edits conditions as rows**, each a path, an operator and a
  value.

And `topology`, `before`, `share` and `uncoveredBy` aren't logic. They name
relations, or bound what an action may write, which is part of the
[access model](access-model.md).

**What they can't say** is what `displayStatus` is full of:

| Needed | By, for example |
|---|---|
| Comparing two numbers | Every replicated type: `ready >= want` |
| Two tests on the same item of a list | Prometheus Operator: a binding's `Accepted` that isn't `True` |
| A sum | Crunchy's PostgresCluster: replicas over its instance sets |
| Part of a text | SealedSecret: what the condition's message says |
| Any of a map's values, or a general "or" | KEDA: a trigger whose health is `Failing` |

## Options for the language

| | For | Against |
|---|---|---|
| **A. Leave status in code** | Nothing to build; typed | Users can't say a type's status; every integration changes the core |
| **B. More operators** (`gt`, `anyOf`, `sum`, `contains`…) | One language; the Studio's rows still work | Ours to design, document and check; each type asks for one more. It ends as an expression language written in YAML |
| **C. CEL for everything**, in place of templates and conditions | One language, and a standard one | Longer wherever a field may be missing; Forms can't be edited from it; every Page, View and Form users wrote breaks |
| **D. CEL where conditions fall short** (recommended) | A standard for the hard rules, the rest as it is | One more notation, and a dependency |
| **E. JSONata or jq** | Good at reshaping data | Turing-complete; not what Kubernetes users know from its API |
| **F. Lua, Starlark or JavaScript** | Says anything | Programs written by whoever edits Views, run in every viewer's browser: a sandbox to keep |
| **G. Rego** | Made for policies | Heavy, and unfamiliar for picking a word |

**D.** CEL always ends, has no side effects, and its users have met it in CRDs,
admission policies and Flux. Go has a mature implementation, should the backend
ever need the same rules.

## Design

### Rules

```yaml
kind: View
spec:
  target: { group: example.com, resource: widgets }
  status:
    - { when: [{ path: spec.paused, op: eq, value: "true" }], value: Paused, intent: warning }
    - { when: [{ path: "status.conditions[type=Ready].status", op: eq, value: "False" }], value: "{{status.conditions[type=Ready].reason ?? 'NotReady'}}", intent: critical }
    - { expression: "status.?readyReplicas.orValue(0) >= spec.?replicas.orValue(1)", value: Available, intent: good }
    - { value: Progressing, intent: warning }
```

- The first rule that matches says the status. A rule with neither `when` nor
  `expression` always matches. It is what a column's `cases` does already.
- `value` is a template, as in `cases`.
- `intent` is the color. Left out, it is the word's in the shared list.
- When no rule matches, the conventions answer. So a View may say only what is
  particular to its type, and one with no `status` is as today.
- `Terminating` comes before any rule: it is true of every type.

### Which language goes where

**A key takes one language, always the same.** Its name says which:

| Key | Takes |
|---|---|
| `path`, `ref`, `of` | A path |
| `where`, `when` | Conditions |
| `value`, `template`, `link`, and texts | Text, with `{{ }}` |
| `expression` | CEL |

A rule has `when` or `expression`, never both. `expression` is Kubernetes' own
name for a CEL field in its admission policies.

**Only those who write Views see it.** Whoever uses the portal sees the word.

- **In the Studio**, a rule starts as rows of conditions. "Use an expression"
  turns it into a field with completion from a live object, what it gives for
  that object, and its errors while typing.
- **In YAML**, nothing says so today: the CRDs' schemas are open
  (`x-kubernetes-preserve-unknown-fields`) while the types settle, so
  `kubectl explain` describes no field and the API server refuses none. Run
  locally, the store validates nothing either. So the portal checks a View's
  rules itself, and the reference is a docs page with the table above. Schemas
  for `status` can come with the CRDs' own.
- **A rule that is wrong says so** on the View and in the Studio. It is skipped
  for the status, never shown as a blank one.

### What an expression reads

`metadata`, `spec`, `status` and the object's other top fields, by their names
with nothing before them: as our paths do, and Flux's expressions, so one
written for Flux needs little change. (Admission policies say `object.`.)

- `spec` and `status` are empty where the object has none, so
  `status.?phase` is safe on a new object.
- CEL has no `$` in names. Where a rule needs the row's printed cells, they are
  `cells` (`cells.Ready`), not `$cells`.
- A `sum` is ours to add. CEL has none for a list.

### The evaluator

One module, `lib/cel.ts`, the only one to import the library. Tried with
[`@marcbachmann/cel-js`](https://github.com/marcbachmann/cel-js) 8.0.1 (MIT, no
dependencies). Every need in the table above could be said in it. It has to:

- **Never see a Secret's values.** `getPath` leaves them out, and CEL doesn't
  go through it: given a whole Secret, `data.password` was read. So what it is
  given comes without them, at any depth.
- **Mind numbers.** An object's are doubles and a literal's are integers: they
  compare, but `spec.replicas + 1` is an error. An integer result is a
  `BigInt`, which `JSON.stringify` refuses.
- **Mind what is missing.** Reading a field that isn't there is an error, so
  `.?` or `has()` is needed: the Studio's check matters.
- **Say which paths are read**, from the parsed expression, for `lib/slim.ts`.
  What it can't tell means the whole object.
- **Bound its work.** CEL ends, but loops in loops over a long list are slow,
  and a View is shared: a limit on an expression's size and nesting (the
  library has them when parsing).
- **Keep parsed expressions**, by their text.

| Library | License | Minified, gzipped |
|---|---|---|
| `@marcbachmann/cel-js` 8.0.1 | MIT | 25 KB |
| `@bufbuild/cel` 0.6.2 | Apache-2.0 | 70 KB |

It is fast enough for a table: 0.09 µs for a simple comparison, where
`matchesWhere` takes 0.06, and 0.2 µs for a Deployment's rule (one laptop, in
Node, already parsed). Desktop's WebKit is still to be measured.

### How `$status` finds its rules

This is the hard part, and it isn't about CEL. `$status` is read by
`getPath(obj, "$status")`, by tables, filters, orders, stats and topologies,
with only the object at hand. Its rules would be in a View, which is found by
the type's *resource* (the object has its *kind*), is loaded like any object,
and may be a draft in the Studio, for that screen alone.

| | For | Against |
|---|---|---|
| **1. A registry** `displayStatus` looks in, filled as Views load | No caller changes | Global: a draft would leak to the rest of the page, and nothing renders again when it changes |
| **2. Passing the rules** to every `getPath` | Explicit | Some 30 files, and one that forgets is silently wrong |
| **3. The object carries its rules**, set where it is read (recommended) | Callers stay as they are; the hook knows the type and the draft | The object handed out isn't the cached one |

**3.** `useResourceList(s)` and `useResource` know the resource and can find its
View, draft included. They hand out objects that carry their rules under a
symbol, so no export, edit or YAML can include them, and `displayStatus` reads
them there. The same object with the same rules must stay the same object (a
`WeakMap`), or every row renders again. Reading Views is itself a list, so the
portal's own types are left out. A prototype should settle this before anything
else is built.

### Lists by metadata alone

`$status` keeps a list metadata-only for the types whose printed cells say it
(`STATUS_FROM_CELLS`). Those rules stay in code: Kubernetes' own types are few,
they change with Kubernetes, and each has two forms that must agree (from the
object, and from its cells). A View's rules keep a list metadata-only when all
they read is `metadata` and `cells`, as Tekton's runs would. Any other needs the
whole object, as today.

### Customized Views

A customized View is a whole copy, and [stays as it is](built-ins.md) when the
portal is upgraded. Once a type's rules move from code to its built-in View, a
copy made before has none, and its type would lose its status. So **a customized
built-in with no `status` takes the original's**, and `status: []` says it wants
only the conventions.

## `observedGeneration`, first

After an edit, until its controller acts, an object's `Ready` is about what it
was before. Only the SealedSecret's rule looks at `observedGeneration`. The
conventions should too, as kstatus does: when the object says one and it is
behind `metadata.generation`, its status is `Progressing`.

- One with no `observedGeneration` is as today.
- What is suspended or paused comes before: its controller may not look at it,
  and it would be `Progressing` for good.
- A `Ready` that is `False` for the last generation is `Progressing` too: the
  edit may be the fix.

It changes what many types show for a moment after an edit, so it goes in its
own pull request, checked against types that report the field and rarely update
it.

## Order of work

1. `observedGeneration` in the conventions.
2. A prototype of objects that carry their rules, measured on a table of
   thousands of rows.
3. `status` on Views with `when` and `intent`, with the Studio's editor. It is
   useful with no CEL at all.
4. `lib/cel.ts` and `expression`.
5. The types' rules, from `displayStatus` to their Views, all in one go, each
   checked to give the word it gave before for every object of the fake.
   Kubernetes' own stay in code, and so do the conventions.
6. Only if Views turn out to need it: `expression` in a column's `cases`.
   Never in a Form's manifests, nor in what an action writes.

If after step 3 few types are left that conditions can't describe, step 4 can
be dropped, and those stay in code.

## Open questions

- **Groups that share a rule** (Istio's, Grafana's): a View with
  `resource: "*"` applies only to types with no View of their own. Repeat the
  rule in each, or let `status` fall back to the group's View?
- **Where the original of a customized View is read from**, since the hub's
  copy is served in its place.
- **A helper for conditions**, such as `condition("Ready")`: shorter than
  `status.conditions.exists(c, …)`, but no longer standard CEL. Conditions in
  `when` may be enough.
