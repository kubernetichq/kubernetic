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
ordered list of Pages. Each Page shows with its own title and icon.

- **Who gets a Profile is decided by `subjects`**: groups and users, taken from
  the user's IdP token, or `kind: AccessPolicy`: everyone that policy is for.
  Groups and users use the same claims and matching rules AccessPolicy does.
  Omitting `subjects` gives the Profile to everyone.
- **A role's members are listed once, on its AccessPolicy.** Each seed Profile
  follows its role's policy (Platform follows `platform-admins`), so adding
  someone to a policy also gives them its sidebar. That is what makes
  onboarding work: `install` adds the installer as a User subject of
  `platform-admins`, and they get the Platform Profile with it. They would
  otherwise land on the Developer fallback: no IdP group names them, and a
  built-in Profile has no object on the hub for `install` to add them to.
- **A user with several Profiles switches between them** in a menu at the top
  of the sidebar. The pick is stored in the browser (`localStorage`, one key
  per user). With no pick, or one that no longer applies, they start on the
  default Profile if they have it, else on the first by `order`.
- **A Profile grants nothing.** It only arranges Pages. A Page appears only if
  the user's AccessPolicies make it visible (`ui.pages`). Sections that end up
  empty are hidden. Pages a Profile leaves out are still reachable by URL and
  by ⌘K.
- **The default Profile is where people start, and the fallback.** A Profile
  with `default: true` still goes to its own subjects like any other. Those
  who have it start on it until they pick another, whatever its `order`
  (which only places it in the switcher), and users no Profile is for fall
  back to it. If several claim it, the first by `order` wins. In the seed,
  Developer is the default: where developers and platform admins start (and
  everyone, run locally), and the fallback for everyone else.
- **Pages carry no navigation of their own.** Where a Page sits is only ever
  set in Profiles. The Studio shows, for each Page, the Profiles and sections
  that list it. Its `category` ("Networking") says what it is about, the same
  for everyone, for search (⌘K) alone: never build the sidebar from it.
- **No page becomes unreachable.** A user with no Profile and no default (or
  who can't read Profiles) gets every visible Page in one alphabetical
  section.
- `explore: true` adds the cluster explorer section, for roles that browse
  whole clusters. It is off unless set: of the seed Profiles only Platform
  sets it.

## Arranging your own sidebar

A Profile is a role's sidebar; what each person does with it is their own.

- **Drag an entry** within its section or to another, as in Linear: the row
  itself follows the pointer up and down (never sideways, nor past the first
  and last entries; no box, no copy of it left behind), and the others give
  way as it passes, so the gap is where it would land. Flicked past the end,
  it lands last. Esc puts it back.
- **Drag a section** by its title, the same way: the whole of it follows the
  pointer, and the sections it passes give way by its height.
- **Right-click the sidebar** for the rest: on an entry, open it in a new tab,
  move it up or down (the keyboard's way to reorder) or hide it; anywhere,
  "Add page" lists the Pages the sidebar doesn't show (hidden, or left out by
  the Profile), under a box that narrows them as one types (Enter takes the
  first), and puts the pick after the entry or in the section clicked;
  "New section" adds an empty one after the section clicked, named where it
  appears (Enter keeps a name the sidebar doesn't have yet, Esc drops it);
  "Reset" brings the Profile's arrangement back. On a section's title: move
  it up or down, rename it, or remove it.
- **It is per browser, like the Profile pick** (`localStorage`, by user and
  Profile; `lib/sidebarLayout.ts`): nothing is written to the hub, so it
  needs no RBAC and no per-user store (see "Why not user opt-in").
- **Sections are the user's to arrange too**: moved, renamed, removed, and
  added. A removed section takes its Pages off with it ("Add page" lists
  them again), and one of the Profile's comes back, empty, by adding a
  section of its name. Renaming one of the Profile's makes it the user's own, as removing
  it and adding another with its Pages would: what the Profile adds to that
  section later doesn't show.
- **The Profile itself is changed through its form**, for everyone it is
  for: the same menu opens it in a dialog ("Edit profile…") for users whose
  RBAC allows changing it. Saving there drops the saver's own arrangement of
  that Profile, so the sidebar shows what they saved.
- **A Profile that changes still gets through.** A Page it gains shows where
  the Profile lists it, a section it gains shows whole (after the one it
  follows in the Profile, when the user moved sections), and one it drops
  goes, its Pages back where the Profile lists them. Only a Page the user
  hid, or a section they removed, stays off.
- **"Lock sidebar"**, the menu's last entry, keeps it as it is: nothing is
  dragged and the menu offers no change (nor "Reset") until "Unlock
  sidebar", there too. Trying to drag says so, in a tooltip beside the row.
  The lock is per browser and user, across their Profiles.
- **Any screen can be starred**, from the top bar beside its title: it
  becomes an entry of a "Favorites" section, first in the sidebar, which
  isn't shown while it has none. Clicking the star again takes it off. A
  favorite is an entry like the rest (dragged to another section, moved,
  hidden) and kept with them. A Page is one by its name; any other screen (a
  type's list, an API group, an object, a Page's table) by its path, named
  as its title was. A list's or an explorer's leaves out the cluster and the
  namespace: followed, it is looked at through the scope, as a Page is. An
  object is where it is, so its path stays whole. A screen the sidebar
  already has outside Favorites (or among Explore's clusters) has no star:
  it would be there twice. Locked, there is no star at all.
- **It grants nothing either.** "Add page" lists only Pages the user's
  AccessPolicies make visible, each reachable by URL and ⌘K already.
- A section the user emptied stays, as a place to drag a Page back into, and
  so does one they added; one of the Profile's with no Page the user may see
  is left out, as before.
- With every section removed, "New section" and "Reset" show in their place
  as buttons: Explore takes no right click, so the menu may be out of reach.
- Explore's clusters aren't arranged, and a user with no Profile (every Page
  in one section) has nothing to arrange.

## Pages for tools that aren't installed

A Page about a tool (Argo CD, Kyverno, cert-manager, …) is noise on a fleet
that doesn't run it. A Page can list the types it is about in `requires`,
usually one CRD of the tool:

```yaml
spec:
  title: Argo CD
  requires:
    - { group: argoproj.io, resource: applications }
```

- **Installed means a `Cluster` says it serves it.** The cluster status
  controller records in each `Cluster`'s `status.resourceTypes` the types it
  serves outside Kubernetes' core groups (those without a dot), as kubectl
  names. An unreachable cluster keeps what it last served. Core types are
  always served.
- **Known at startup.** The UI reads the one watched list of `Cluster`s the
  sidebar lists anyway, rather than asking every cluster's discovery from the
  browser. The sidebar waits for it with the Pages and Profiles, so nothing
  shows and then goes; a CRD installed later shows on the next probe,
  pushed by the watch.
- **Unknown hides nothing.** When no `Cluster` reports types (the controller
  hasn't run, or the user can't read `Cluster`s), every Page shows.
- **It hides; it doesn't gate.** A Page whose `requires` no cluster serves
  is left out of the sidebar and ⌘K, like a Page no Profile lists. It stays
  reachable by URL, where it says which types are missing, and the Studio
  lists and edits it as usual. It grants and denies nothing.
- **Forms go by the type they create.** A Form whose `target` no cluster
  serves is left out of ⌘K and the Self-service catalog (a `cards` widget's
  `onlyAvailable`), and says so when reached by URL. That is no guess, as a
  Page's queries would be: a Form has one target. One with none, or that needs
  more, says it in `requires`. The Studio lists every Form.
- **Widgets take the same `requires`.** A Page that isn't about the tool
  (Home, a team's page) can drop its Argo CD stat without dropping the Page.
  The Studio canvas still shows such widgets so they can be edited.
- **Explicit, not inferred.** The Page's widget queries could imply it, but
  a Page mixing types would be hidden or shown by accident. `requires` says
  it, and the Studio shows it.
- **Not on Profiles or Pages.** Their built-ins are served from the binary
  and have no object on the hub to hold a status, and whether a tool runs is
  a fact about a cluster, not about a sidebar.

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
`profiles` Page lists them. The `profile` Form creates them and, for
Profiles it created, edits them. Sections and pages are `list` fields: add,
remove, and reorder them with arrows or by dragging. Delete is the built-in
table action. The profile switcher links there for users whose RBAC allows
creating, changing or deleting Profiles. Kubernetes RBAC on `profiles` is the
only gate. `ui.pages` decides who sees the Page itself.

The Form engine gained three generic field features for this, usable
by any form:

- `type: list`: repeatable, nestable groups of fields.
- `optionsFrom`: select options listed from a query, one per object or, with
  `path`, one per entry of a list in it.
- `type: icon`: an icon picker.

## Built-in objects

The Profiles, the `profiles` Page and the `profile` form ship with the IDP as
built-ins: served from the binary, customizable on the hub, and always
resettable to the original. That is also what keeps a bad edit from locking
admins out of the screens that fix it. See [Built-ins](built-ins.md).

## Later

- Moving a Page from one section to another by dragging. Today that means
  removing it from one section and adding it to the other.
- Clearing the description or icon on edit. Saving is a server-side apply,
  which keeps top-level keys the form leaves out. This affects every
  Form, not just this one.
- A server-side default per user, once there is somewhere to keep user
  preferences.
- Non-Page entries (external links, a pinned cluster).
