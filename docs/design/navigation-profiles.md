# Navigation profiles

**Status:** Accepted (implemented as the `Profile` CRD).

## Goal

Different roles need different sidebars. On-call wants triage first, a product
team wants its own services, platform admins want the whole fleet and the
Studio. Until now the sidebar was one layout for everyone: each Page named its
own `navigation.section`, trimmed by what the user's AccessPolicies make
visible. A Page could sit in only one section, in one order, for everyone.

## Decision

A `Profile` CR on the hub is a complete sidebar: ordered sections, each an
ordered list of Pages, with optional per-entry title and icon overrides.

- **Who gets a Profile is decided by `subjects`**: groups and users, taken from
  the user's IdP token. These are the same claims and the same matching rules
  AccessPolicy uses. Omitting `subjects` gives the Profile to everyone.
- **A user with several Profiles switches between them** in a menu at the top
  of the sidebar. The pick is stored in the browser (`localStorage`, one key
  per user). A pick that no longer applies falls back to the first Profile by
  `order`.
- **A Profile grants nothing.** It only arranges Pages. A Page appears only if
  the user's AccessPolicies make it visible (`ui.pages`). Sections that end up
  empty are hidden. Pages a Profile leaves out are still reachable by URL and
  by ⌘K.
- **The default Profile is the fallback.** A Profile with `default: true`
  still goes to its own subjects like any other, and is also what users no
  Profile is for fall back to. If several claim it, the first by `order`
  wins. In the seed, Developer is the default: the baseline for developers,
  and the fallback for everyone else.
- **Pages carry no navigation of their own.** Where a Page sits is only ever
  set in Profiles. The Studio shows, for each Page, the Profiles and sections
  that list it.
- **No page becomes unreachable.** A user with no Profile and no default (or
  who can't read Profiles) gets every visible Page in one alphabetical
  section.
- `explore: false` hides the cluster explorer section for roles that don't
  browse whole clusters.

## Options considered

| Option | How membership is decided | Verdict |
|---|---|---|
| Group/user subjects | Admin maps IdP groups to Profiles, like AccessPolicy | **Chosen** |
| Derived from permissions | A Profile applies if the user can see its Pages, or passes some access check | Rejected |
| User opt-in | Users choose which Profiles they belong to | Rejected as the membership model; kept as the switcher among assigned Profiles |
| Attach to AccessPolicy (`ui.profiles`) | A policy lists the Profiles its subjects get | Rejected for now |

### Why subjects

- **It's how comparable products work.** In Salesforce, admins build Lightning
  apps, each with its own navigation, and assign them to user profiles. Users
  switch apps from the App Launcher, which remembers the last one. Model-driven
  Power Apps work the same way: each app has its own site map, and security
  roles decide which apps a user sees. Backstage defines its sidebar in code,
  the same for everyone. That is the limitation this design removes.
- **It uses identity we already trust.** Groups come from the IdP token the hub
  already relays. Nothing new has to be verified or stored.
- **It's declarative and GitOps-friendly.** Profiles live in Git next to the
  AccessPolicies for the same groups and go through the same review.

### Why not derive it from permissions

- Every Profile would already "match" a user who can see at least one of its
  Pages, because Pages are filtered by AccessPolicy anyway. So a derived rule
  either adds nothing or needs a stricter test ("can see all Pages", "may
  patch Deployments in prod"). A stricter test makes membership an accident of
  RBAC: a new rule silently changes someone's sidebar.
- A real permission test would need `SelfSubjectAccessReview`s per Profile,
  fanned out to clusters as the user, on every load. The alternative is the hub
  deciding from its own copy of the rules. The access model rules that out
  ("the IDP never decides on its own").

### Why not user opt-in

- The backend is stateless apart from CRs on the hub. Per-user membership needs
  a per-user store (a CR per user, or a database) that only the IDP writes. That
  is a new trust surface for a cosmetic setting.
- Onboarding gets worse. A new engineer sees a switcher full of Profiles
  instead of the one their team set up.
- The need behind it, "I'm on call this week, give me that view", is met by
  the switcher among the Profiles you're assigned. The group that puts you on
  call should be what grants the on-call Profile.

### Why not attach to AccessPolicy

It would avoid repeating subjects, but it ties presentation to authorization.
A change to a sidebar would then mean editing, and reviewing, a policy that
grants cluster access. If repeating subjects becomes painful, `ui.profiles` on
AccessPolicy can be added later as a second way to assign Profiles.

## Managing Profiles

Profiles are managed like any other CR, with no screen of their own. The
`profiles` Page lists them. The `profile` ResourceForm creates them and, for
Profiles it created, edits them. Sections and pages are `list` fields: add,
remove, and reorder them with arrows or by dragging. Delete is the built-in
table action. The profile switcher links there for users whose RBAC allows
creating, changing or deleting Profiles. Kubernetes RBAC on `profiles` is the
only gate. `ui.pages` decides who sees the Page itself.

The ResourceForm engine gained three generic field features for this, usable
by any form:

- `type: list`: repeatable, nestable groups of fields.
- `optionsFrom`: select options listed from a query.
- `type: icon`: an icon picker.

## Built-in objects

Admins edit IDP screens from IDP screens, so a bad edit to the wrong one can
lock them out. If the `profiles` Page loses its table, nobody can manage
Profiles from the UI any more. If the `studio` Page breaks, the way into the
page editor goes with it. Objects the IDP's own management depends on are
therefore labelled `idp.kubernetic.io/built-in: "true"`:

| Object | Why it is built in |
|---|---|
| Page `profiles` | Only screen for managing Profiles |
| Page `studio` | Entry point to editing every Page, form and view |
| Page `access` | Where admins check who can do what, the first stop when access is wrong |
| ResourceForm `profile` | Creates and edits Profiles for the `profiles` Page |
| ResourceForm `page` | Creates Pages |

On the hub, a ValidatingAdmissionPolicy denies creating, changing or deleting
objects with that label. The only exemption is the IDP controller's
ServiceAccount, which installs them. So the guarantee comes from Kubernetes,
not the UI, and it holds for kubectl too. The fake backend enforces it the
same way, with a 403. The UI reflects it: Edit and Delete are disabled with the
reason, YAML is read-only, the Studio isn't offered, and built-in pages carry a
badge.

Considered and left editable:

- **`home`**: it's the organization's own dashboard, and customizing it is the
  point. Deleting it only breaks the default landing route, which is
  recoverable from any other screen.
- **Other Pages, views and forms**: breaking them loses a screen, not access to
  the tools that fix it.
- **Profiles**: they can't lock anyone out. They never grant access,
  "Manage profiles" in the switcher doesn't depend on any Profile, and a user
  with no Profile (the default one deleted too) still gets every visible Page.
- **AccessPolicies**: removing your own `ui.studio` or rules is a real
  lockout, but policies must stay editable. The mitigation is delivery:
  AccessPolicies come from Git through Flux, so a bad change is reverted
  there, not in the UI.

## Later

- Moving a Page from one section to another by dragging. Today that means
  removing it from one section and adding it to the other.
- Clearing the description or icon on edit. Saving is a server-side apply,
  which keeps top-level keys the form leaves out. Sections are replaced whole,
  so clearing a page's title override works. This affects every ResourceForm,
  not just this one.
- A server-side default per user, once there is somewhere to keep user
  preferences.
- Non-Page entries (external links, a pinned cluster).
