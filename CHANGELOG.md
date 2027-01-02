# Changelog

What changes in Kubernetic, version by version, newest first. One version
covers everything released together: the desktop apps, the CLI, the image and
the demo package. The format is [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- **Tables show what is ready at a glance.** Ready is a box for each container
  or replica, filled for those ready and hollow for those not, in the color of
  the status (over ten, a bar). Hovering a pod's names each container and what
  it is doing. Sorting by Ready puts the least ready first. DaemonSets and
  ReplicaSets have it too, in place of their counts, which the columns menu
  turns back on. How long ago a pod last restarted counts on. A condition says
  `Ready` or `NotReady`, not True or False; yes and no are checkboxes (click a
  CronJob's Suspend to suspend or resume it), and zeros and empty values are
  dimmed. A View's or a Page's columns can be shown the same ways, in the Studio
  too.
- **Names, images and revisions are easier to scan.** The part of a name
  Kubernetes generated is fainter in tables (`payments-api`, then its random
  ending), an image is its name and tag, and a Flux or Argo CD revision its
  branch and short commit. Hovering shows all of it, to copy. A View's or a
  Page's columns can use the same `image` and `revision` formats.
- **See what changes as it does.** In a table, a row is lit softly once when its
  status, what is ready, a restart count, a checkbox, an image or a revision
  changes, which fades to its new value, and so is a row just created. When many
  change at once none are, nor where your system asks for reduced motion.
- **See why from the status.** Hovering a status that isn't well says why, in a
  table and on an object's page: a container's error and last exit code, what
  keeps a pod from being scheduled, the message of the condition behind it, or
  else its last warning event.
- **What fails comes first** in lists, until you sort by a column: pods,
  workloads, Jobs and nodes, and the types of Argo CD, Flux, cert-manager, Crossplane
  and the other integrations. Runs and backups stay newest first. A View's
  `order` does the same for any type.
- **Open what you just created.** The message shown after creating something, by
  a form, from YAML or with an action such as a CronJob's "Run now", has an
  "Open" button that goes to it.
- **Install an operator by a form.** On the Operators page, "New
  Operator" lists the catalog's operators, then the channels and versions of the one you
  pick, and asks whether each install plan waits for approval. It offers the
  namespaces operators can be installed in, starting at one for the whole
  cluster.
- A new Postgres cluster (CloudNativePG) can go without backups, and does unless
  you turn them on: the form then asks for a bucket.
- The Postgres cluster form offers Postgres 19, and the latest minor of 18, 17
  and 16. The newest is listed first and picked by default.
- **See why a pod is failing.** A pod's page lists its containers: what each is
  doing, its restarts, how it last ended with its exit code, and a link to its
  logs. Init containers are listed too, and the Logs tab now reads theirs.
- **Logs from before a restart.** Once a container has restarted, Logs can show
  what its previous run wrote, as `kubectl logs --previous` does; its last exit
  on the pod's page opens it.
- **Find an object by name with `⌘/`** (`Ctrl+/`): Deployments, StatefulSets,
  DaemonSets, CronJobs, Services and Namespaces, in the cluster and namespace
  picked in the top bar (an × beside each searches beyond it). A pod's whole
  name finds its Deployment. Any other type is added by its View's `search`.
- **Find what to create on Self-service.** It has a search box (`/`), by name,
  description or category, and groups its forms by category, applications and
  namespaces first. A Page's Cards widget can do the same: `search`, `groupBy`
  and `order`, in the Studio too. Hovering a card whose text is cut short shows
  all of it.
- **Pages have a category** (`spec.category`, in the Studio too), such as Networking or
  Security: `⌘K` shows it beside each page, in place of its section in your
  sidebar, and finds pages by it. The lists of Pages have it as a column.
- The user menu links to the documentation.

### Changed

- Overview counts the pods that are healthy, running or completed, and its counts
  of clusters, nodes and pods turn yellow under 100% and red under 90%, as
  Workloads' do: they were green whatever they said.
- On Overview, "Pods that need attention" takes the page's width, so a status is
  no longer cut short, nor restarts and age out of view.
- An object's conditions are on its Metadata tab, over its labels and
  annotations, rather than on Overview. What says something is wrong
  stays on Overview, while it is: a pod no node takes, a Deployment that isn't
  available or whose rollout stalled, a node that isn't ready or is short of
  memory or disk.
- A new Postgres cluster (CloudNativePG) starts small: one instance, a 10Gi
  volume and no backups.
- The Postgres page is now CloudNativePG, after the operator it shows, as Crunchy
  Postgres is, and so are its forms: "New CloudNativePG cluster". Searching
  "postgres" still finds them: a page or a form may have `keywords` that search
  finds it by.
- Search and Self-service offer only the forms for what at least one of your
  clusters runs, as the sidebar does with pages.
- Search names a form as its title is written: "New Argo CD application", not
  "New argo cd application".
- An install plan waiting for approval has Approve as its page's main button;
  Edit is in the menu beside it. Views can do the same for an action of their
  own, with `primary`.

### Fixed

- With all clusters picked, `⌘K` finds the types any of them serves, such as
  OpenShift's Routes: it knew the default cluster's alone.
- Restarts on Overview, and of a CloudNativePG cluster's instances, count every
  container of a pod, and say how long ago the last was: they counted the first
  container alone.
- A Cards widget added in the Studio lists your clusters: it asked for the demo's
  hub, and failed anywhere else.
- The Studio page no longer names a cluster as where its resources are, which made
  no sense run locally.
- `/studio` and `/explore` open the Studio and the cluster explorer.
- "Controlled by" on a pod's page opens what it names.
- Tab reaches a form's pickers, switches and buttons, and every dialog's
  buttons, in Safari and the macOS app: it went from one text field to the next.
- A form opens on its namespace, or its cluster, while that is still to be
  picked, rather than on the field after it.
- Typing in a long list, such as a form's select, keeps the best match in view:
  it could be scrolled out of sight under the search box.
- A table in a card with no title, such as a Postgres cluster's Instances, no
  longer has its search box against the card's top edge.
- In dark mode, the button that confirms a deletion is white on a deeper red.
- "What's new" stays closed once you close it: it opened again on leaving the
  Studio.
- An operator's Subscription that is up to date no longer flips between
  Installing and AtLatestKnown for a while after an upgrade.

## [5.2.0] - 2026-12-31

### Added

- **Flux: reconcile with source.** On a Kustomization, a Helm release or a Helm
  chart, has Flux fetch what it reads first, then apply what it finds, as
  `flux reconcile --with-source` does. The confirmation shows every object it
  touches.
- **Flux: force an upgrade, or reset a Helm release's failures**, for one that
  ran out of retries.
- **Flux: suspend and resume everything Flux can**: sources, Helm charts, image
  repositories, policies and update automations, artifact generators, alerts,
  providers and receivers, as well as Kustomizations and Helm releases.
- **Flux: history.** A Kustomization shows the revisions it applied and how each
  went, a Helm release the releases it made.
- **Flux: controller logs.** Whatever a Flux controller reconciles has a tab
  with the lines it wrote about it, followed live.
- **Flux: from an object to its source.** The source, the dependencies, the
  values and variables a Kustomization or Helm release reads are links, and a
  Helm release's Topology shows all it installed.
- **Flux itself**, on the Flux page: its controllers and their versions, and
  what they last did and what went wrong.
- **Forms for Flux**: Git, OCI and Helm repositories, Kustomizations, Helm
  releases, alerts and notification providers.
- **Velero.** A page with every cluster's backups, the newest first, the
  schedules that take them and when each runs next, the storage they are kept
  in, what was restored, and Velero's own server and node agents. It counts
  what failed, which storage can't be reached, and which namespaces no running
  schedule covers.
- **Velero: back up, restore, delete.** Back up now from a schedule, pause and
  resume it, restore a backup or a schedule's last one, or delete one with its
  data. Forms make a backup, a schedule, or a restore, of some namespaces,
  kinds or labels only, or under another name, and the storage and snapshot
  locations they use, which can be made read-only.
- **Velero: volumes.** A backup lists the volumes whose files or snapshot data
  it copies, as they are copied, and a restore those it brings back; one can be
  stopped. A storage location shows the repositories they are kept in.
- **Velero: logs and metrics.** A backup or a restore only counts its errors: its
  Controller logs tab shows what they were while the server's log holds them,
  and "Download log" gets the whole log from the storage. A schedule's Metrics
  tab charts how long ago its last good backup was, how they ended (refused
  ones too), how long they took, how big they are, how many objects they hold
  and the volume snapshots they took; a storage location's, when it could be
  reached. On the page, backups and restores a day are drawn behind their
  counts, and a chart shows the time since each schedule's last good backup, so
  one that quietly stopped stands out.
- **Topology follows custom resources down.** A Velero schedule shows its
  backups, a backup the volumes it copied and its restores, a storage location
  what it keeps; a certificate its requests, orders and challenges; a Postgres
  cluster its scheduled backups, backups, poolers and databases; a
  ClusterExternalSecret its ExternalSecrets. Each shows its parent too, and a
  long history its newest five, the older a click away. For your own types, a
  View's `topology` takes `children`.
- **KEDA.** A page of its own for what KEDA scales: which ScaledObjects are
  active, idle, paused or can't read their triggers, the Jobs its ScaledJobs
  run, trigger authentications, where it sends its events, and its HTTP add-on
  where a cluster has it.
- **KEDA: pause and resume.** Pause a ScaledObject where it is, at a count you
  give, or only from scaling in or out; force one active; and pause a ScaledJob.
  Each shows its triggers, and in a Metrics tab the replicas, what every trigger
  read, how long that took and what failed. A ScaledObject's page, and an HTTP
  scaled object's, has the replicas over time, while paused too, and the pods of
  the workload it scales, and its Topology leads to them. A ScaledJob's has its
  running Jobs over time, its Jobs and their pods, those running first.
- **Forms for KEDA**: scaled objects and jobs, on any of KEDA's triggers,
  trigger authentications, HTTP scaled objects, interceptor routes and
  CloudEvent sources.
- **Karpenter.** A page of its own for the nodes Karpenter launches: its node
  pools with what they run against their limits, the nodes on their way and why
  one hasn't joined, those that drifted, the EC2 node classes they are made
  from, and what Karpenter last did. A pool shows its requirements, its
  disruption budgets and its node claims, and in a Metrics tab its CPU and
  memory beside what its pods request, and the nodes taken down. Each has the
  lines Karpenter's controller wrote about it.
- **Karpenter: from a node to its pool.** A node Karpenter launched links to its
  node claim and node pool, and its Topology starts at the pool. Block or allow
  its disruption from its actions, and set a pool's CPU limit or node count.
- **Forms for Karpenter**: node pools and EC2 node classes.
- **Secrets Store CSI Driver.** A page of its own for the secrets it mounts in
  pods from Vault, Azure, AWS or Google Cloud: the pods that wait for theirs and
  why, the classes, which file and version each pod got, the Secrets kept in
  step, and failed mounts and rotation checks over time. A class shows what it fetches
  and the pods that mount it, a pod links to its classes, and Topology draws
  both. With a form to create or edit a class.
- **Views: related objects.** A view can read an object that its own names, such
  as the workload an autoscaler scales, in its summary fields and its widgets,
  and draw that workload in the Topology.
- **Views and Pages: the order of a table.** A table can start with the rows
  that matter first, such as the Jobs still running, then the newest.
- **Jobs in the Topology**: those running come first, and the completed ones
  stack behind the newest of them, a + away. A failed one stays in sight.
- **A Logs widget** for your own Pages and Views: the logs of the pods a query
  lists, or only their lines about one thing, read as JSON or logfmt.
- **Views say how a list is sorted** at first (`sort`), and a form's select can
  list objects by what its other fields say (`{{values.cluster}}`).
- **For your own Pages, Views and Forms:** columns for a duration, a cron
  expression and its next run, a form field that says what a cron expression
  means, lists of what nothing covers (`uncoveredBy`), tables that hide while
  empty, charts that hide where nothing is monitored, a title for a card's
  history, a meter of a value's share of a limit on the same object (`of`),
  summary fields left out while empty, and actions that offer the link a controller answers with (`open`).
- **Argo CD: ApplicationSets and projects.** Both are on the Argo CD page: an
  ApplicationSet with the applications it generates and whether they are up to
  date, a project with where its applications may deploy, its sync windows and
  the applications in it. A form makes a project.
- **Argo CD: sync another revision**, or without deleting what left the source.
  An application lists the revisions it deployed, to go back to one.
- **Argo CD: Topology shows what an application deployed**, in whichever cluster
  that is, down to its pods, with what is out of sync. It replaces the Resources
  tab. What it deployed shows the application above it, also from another
  cluster. For your own types, a View's `topology` takes `cluster` and
  `annotation`.
- **Argo CD: terminate a sync, refresh, and turn auto-sync on or off.**
- **Argo CD: what the last sync did** with each resource, hooks included, and a
  tab with the lines the controller wrote about the application.
- **Sealed Secrets**: a page with which were unsealed and why the others
  weren't, the keys that open them and the controller; each one's scope, keys
  and Secret, and what the controller logged about it.
- **A form to seal values** for a cluster's Sealed Secrets controller, with no
  `kubeseal`: they are encrypted in your browser, for the scope you pick, and
  leave it only so. Editing one replaces, adds or removes single keys.
- **Gatekeeper**: a page with every constraint, whatever its kind, what breaks
  each (a click opens the object), the policies that don't compile, and what
  its webhook and audits did over time.
- **Change a constraint's enforcement** between dryrun, warn and deny from its
  menu, and create or edit one with a form.
- A View, a Form and a Page's table can be of every type of an API group
  (`resource: "*"`), those installed later too.
- **Argo Rollouts**: a page with the rollouts of every cluster, those paused or
  degraded first, the analyses that judged them, experiments and templates. A
  rollout shows its canary's steps and where it is, its revisions, what each
  analysis measured, and its controller's logs.
- **Argo Rollouts: traffic.** What splits a rollout's traffic (Istio, Gateway
  API, ingress-nginx, an AWS load balancer, Traefik), how much each version gets
  now, and links to the route and Services it does it with.
- **Argo Rollouts: promote, abort, undo.** Promote, promote fully, skip a step,
  abort, retry, restart, pause, or go back to an earlier revision, as
  `kubectl argo rollouts` does, each showing exactly what it changes.
- **Forms for Argo Rollouts**: canary and blue-green rollouts, and analysis
  templates that query Prometheus.
- A View's action can patch an object's status, or take a field from another
  object that is picked, and a Form can say which objects it edits.
- **OpenTelemetry**: a page with the collectors the OpenTelemetry Operator
  runs, which of them don't start, what they receive, send and lose over time,
  and the pods it instrumented. A collector shows its pods, its pipelines, its
  logs and its own metrics.
- Create and edit a collector or an Instrumentation with a form, and scale a
  collector or have the operator leave it alone from its menu.
- A form's YAML field says when a key has no value (`batch:`), which the
  cluster would have left out without a word.
- **MetalLB**: a page with how full each address pool is, how it is announced,
  the LoadBalancer Services with an address and those still waiting, with why,
  and the BGP sessions that are down. A Service's page says which pool its
  address is from and which nodes announce it.
- **Forms for MetalLB's** address pools, L2 and BGP advertisements and BGP
  peers.
- A Page's list can be only of the clusters that serve another type
  (`servedWith`), and a column's meter a share of several fields together.
- **Tekton**: a page with the pipeline runs in progress, the latest failures
  and why, each pipeline with how its last run went, and how many runs a day
  succeed and fail. A run shows its tasks, their pods, and the logs of each
  step, opening on the one that failed.
- **Tekton: start, run again, cancel.** Start a pipeline with a form that asks
  for its own parameters and workspaces, run one again as it was, or cancel a
  run, letting its `finally` tasks run or not.
- **Argo Workflows**: a page with the workflows in progress, the latest
  failures, the schedules with their next and last run, each template with how
  its last workflow went, and how many end well or fail over time. A workflow
  shows why a step failed, its steps as a graph on its Topology, and the logs of
  each, opening on the one that failed.
- **Argo Workflows: submit, submit again, suspend, resume, stop, terminate.**
  Submit from a template with a form that asks for its own parameters, and
  approve a step that waits. Run a cron workflow now, suspend it or resume it,
  and create one with a form.
- A schedule in a time zone of its own says when it next runs there, and one
  with several schedules says the first of them.
- A View's action can open a Form with fields filled in from the object, a
  Form's list can be made of what another object lists, and a View's columns
  can read the newest object of another type (a pipeline's last run).
- **Longhorn**: a page with the volumes that are degraded or faulted first, how
  full each node's disks are, and the backups, their targets and what runs on a
  schedule. A volume leads to its claim, the pods using it and where each
  replica lives, and a claim leads back to its volume.
- Take a snapshot of a Longhorn volume, back one up, change how many replicas a
  volume has, and have a node take no replicas or move those it has. Forms for
  recurring jobs and backup targets.
- **Kafka, run by Strimzi**: a page with every Kafka cluster, its topics, users
  and node pools, and the Connect clusters and connectors moving data in and out,
  those with something wrong first. Where Prometheus has them: the messages coming
  in, how far behind consumers are, and when a cluster's certificates expire.
- Pause and resume Strimzi's reconciliation, restart a connector or only the
  tasks of it that failed, pause, stop and start one, restart the pods of a Kafka
  or Connect cluster one at a time, and set how many brokers or workers there
  are. Forms for Kafka clusters, topics and users.
- The logs of an operator that writes `Kind(namespace/name)` in its lines, as
  Strimzi's does, can be shown for one object.
- A column can read every value of a map (`status.diskStatus[*].storageMaximum`),
  as it reads a list's.
- **Cluster API**: a page with the clusters a management cluster runs, those with
  something wrong first, their machines and why one isn't running, and charts of
  the clusters it can't connect to and what it fails to reconcile. A cluster's
  status says whether its machines work, where its phase stays Provisioned, and
  its topology leads down to each machine and what the provider made for it.
  Where kube-state-metrics has the config Cluster API maintains for it, charts
  show how many machines each control plane and MachineDeployment had.
- Pause and resume a Cluster API cluster, scale its control plane and workers,
  and replace their machines. A form makes a cluster from a ClusterClass, and
  edits one made so.
- A chart of a Page or a View can be left out while its queries return nothing.
- **Knative**: a page with the services Knative Serving runs, the revisions
  their traffic goes to and which have scaled to zero, and Eventing's brokers
  and triggers, with what each trigger passes on and the deliveries that failed.
- **Move traffic between a Knative service's revisions**, all of it or a share:
  a trial of a new revision, or the way back to an earlier one. The
  confirmation shows how it is shared out, and "Send all to the latest" follows
  new revisions again.
- **Forms for Knative** services and triggers.
- **OpenShift**: a page with the version of every OpenShift cluster and how far
  its update has got, the operators that are degraded or unavailable and why,
  the machine config pools with nodes still to update, and the machines that
  failed or haven't joined.
- **OpenShift: Routes**, on the Networking page beside Ingresses: the hostname,
  the encryption and the Services each goes to, and why the router refused one.
- **OpenShift: scale a machine set, pause and resume a machine config pool.**
- **Operators** (Operator Lifecycle Manager, on every OpenShift): a page with
  the operators installed, each once however many namespaces it watches, those
  that failed and why, the upgrades waiting for approval, the subscriptions
  that can't be resolved and the catalogs that don't answer.
- **Approve an install plan**, after seeing every object it would create. A
  Subscription's Topology leads to its install plans, the version installed and
  what runs it.
- **A Service's Topology shows what sends it traffic**: the OpenShift Routes,
  Gateway API and Traefik routes and Knative triggers of its namespace that
  name it, beside what manages it.
- **Trivy Operator.** A Trivy page shows the critical vulnerabilities in what
  runs, the images with a secret left in them, how workloads and roles are set
  up, and how each cluster does on its compliance benchmarks. Open a report for
  its findings, the worst first, those a newer version fixes apart from those
  with no fix yet.
- **Security, on every workload.** Where Trivy Operator runs, a Deployment, a
  pod and the like have a tab with their own reports.

### Changed

- Topology goes straight from a Deployment, or anything else that runs its pods
  through ReplicaSets, to the pods, without drawing the ReplicaSets between. For
  your own types, a View's `topology` takes `skipped`.
- "How to upgrade", shown in the Portal edition when a newer version is out,
  opens the upgrade steps in the [docs](https://docs.kubernetic.com/portal/upgrading).

### Fixed

- Fields, in forms, search boxes and the Studio alike, no longer correct,
  complete, capitalize or spell-check what you type.
- Values in a monospaced font sit level with the rest of their row.
- An object's Topology stays where it is while it loads, and from one object to the
  next, instead of its card moving and changing height.
- A long value in a card of fields uses the room there is before it is cut
  short.
- The Argo CD page shows the applications of the clusters and namespaces you
  chose, and its form creates them in the cluster you choose. Both were tied to
  one cluster's name, so in the desktop app they said that "the local store
  doesn't have a resource type".
- An Argo CD application deployed to its own cluster (`in-cluster`), or to a
  cluster given by its URL, shows its resources, instead of "cluster in-cluster
  is unreachable".
- Argo CD applications with several sources show their repository, path and
  revision.
- Argo CD's Sync keeps the application's own sync options, instead of always
  creating the namespace.
- An Argo CD application created with "Sync automatically" off no longer syncs
  by itself.
- A condition's message takes the width the table has to spare, and is cut to one
  line only where that ends, with all of it on hover.
- Editing an object by its form, a list whose items share a name keeps each of
  them, and removes the one you remove.
- Flux alerts and notification providers show on clusters whose Flux serves an
  older version of them, instead of "Not installed".
- A Secret created with `kubectl apply` no longer shows its values in its
  annotations: kubectl keeps a copy of them there
  (`last-applied-configuration`), which only the YAML tab and an edit now read.
- A type that shares its name with another (Knative's Service and Kubernetes'
  own) no longer shows the other's events, nor its status.
- A custom resource's column read from a label or annotation whose name has
  dots showed nothing where the CRD wrote it in quotes.
- Topology said an object's owner could not be read where its controller wrote
  the owner's kind in lower case, as some of OpenShift's do.
- A custom resource's column that counts what is ready is shown as a number, no
  longer as a status.

## [5.1.1] - 2026-12-25

### Added

- **What's new.** After an upgrade, Kubernetic shows what changed since the
  version you last used, every version in between included, once. The user
  menu and About open it again, with every earlier version a click away.
- **The desktop app updates itself**, on macOS, Windows and Linux: click
  "Update" and it restarts on the new version.
- **Check for updates when you want.** Kubernetic > Check for Updates… on macOS, and
  a button in About on every desktop, look for a newer version at once,
  instead of waiting for the daily check.
- **Tabs in several windows**, in the desktop app on macOS and Windows: drag a
  tab off the window to give it one of its own, on another screen if you like,
  and drop it among another window's tabs to bring them together again. The
  tab's menu moves it too, and merges all windows into one. The app
  starts with one window, holding the tabs of all those you had open. A tab
  in a new window shows what it showed at once, without loading it again.
- **Each tab has its own cluster and namespace**, in the desktop app on macOS
  and Windows: pick another in one tab and the others stay where they are. A
  new tab starts where the one you opened it from is, and two tabs on the same
  screen show the cluster or namespace that tells them apart.
- **Recent clusters and namespaces.** Where the cluster or namespace list is
  long, the ones you picked last come first, so switching between the few you
  use takes no searching.
- **Your mouse's back and forward buttons** work in the desktop app, as they do
  in a browser.
- **Search in logs.** A search box over every log marks what you type, counts the
  lines that have it and steps through them (Enter and ⇧Enter), or shows only
  those lines. / goes to it.
- **A Secret's values as text.** Edit on a Secret, and its YAML tab, show every
  key and its value decoded, in one box you can paste into, and encode them when
  you save. "Manifest" switches to the whole object, as before.
- **Windows on Arm.** The desktop app and the CLI come as native ARM64 builds
  too. If you run the other Windows app there, download the ARM64 one once: an
  update keeps the kind you have.
- **Discord community.** The user menu links to it, to ask, suggest or follow along.
- **A Helm chart for the Portal edition.** `helm install` sets it up on your
  cluster and `helm upgrade` moves it to a new version. The resource types are
  one file, for a cluster admin to review and apply.

### Changed

- Port forwards come back by themselves after your computer sleeps or changes
  network, after you sign in to the cluster again, and when a StatefulSet's pod
  is recreated. "Reconnect" on one that is down tries at once.
- Logs open with a container's last 1,000 lines, instead of 200.
- A stack trace inside a JSON log line reads line by line, instead of as one long
  line full of `\n`.
- The desktop app's window can be made much smaller, so two fit side by side.
- Kubernetic starts in your theme's colors, instead of turning to them once it
  has loaded.
- Scrollbars look and behave the same on every card, and no longer cover a
  table's header row.
- In the cluster and namespace lists, Space picks the row the arrows are on
  and keeps the list open: where several can be picked, it adds the row or
  takes it off, as a ⌘-click does.

### Fixed

- The cluster and namespace lists open with an empty search from the keyboard
  too, instead of on what you typed the last time.
- When a cluster doesn't answer at first, Kubernetic keeps trying, instead of
  showing "Cluster unreachable" until you leave the screen.
- Lists stay live in the desktop app: they stopped updating by themselves for a
  while about ten seconds after it started, and, there and in Safari, whenever
  the configuration was reloaded.
- The cluster and namespace lists widen to fit long names, instead of
  wrapping them. The arrow keys always move, a search finds only the
  clusters and namespaces there are, and clearing it puts the rows back in
  their order.
- Clusters whose kubeconfig signs in with `auth-provider: oidc` can be reached,
  as with kubectl: an expired token is refreshed, and saved to the kubeconfig.
- A cluster that connects but never answers no longer keeps lists over all
  clusters from loading: they show the others, and say which didn't answer.
- Copy from a terminal with the keyboard on Linux and Windows: Ctrl+Shift+C, or
  Ctrl+C while text is selected (with none, it still interrupts).

## [5.1.0] - 2026-12-15

The first public release of Kubernetic 5: Kubernetic rebuilt as the
Kubernetes-native developer portal, for your desktop or your whole team. It
replaces Kubernetic 4.x, the Electron app, in place. Versions 5.0.0 to 5.0.9
came before it, unannounced; this entry covers them too.

### Added

- **Two editions.** The Desktop edition runs on your machine with your
  kubeconfig, every context a cluster, and is free. The Portal edition runs
  in a cluster (the hub), shared by your team, who sign in with Google.
- **Two clusters free.** A Portal installation reaches up to 2 clusters, the
  hub's own included, without a license key. Premium's key covers more. The
  Desktop edition reaches every context of your kubeconfig.
- **Open source.** Everything outside the `ee/` directories is under the
  Apache License 2.0, in one public repository; `ee/` is source-available
  under the Kubernetic EE License.
- **As you, never as an admin.** Every request reaches a cluster with your
  own credentials, so Kubernetes RBAC alone decides what you see and do. The
  Portal edition holds no credentials that act for its users.
- **Apps for macOS, Windows and Linux,** and a CLI, `kubernetic`, that serves
  the same portal in your browser. On Windows the app reads your WSL
  distro's kubeconfig too.
- **Every resource, every cluster.** Any type a cluster serves, CRDs
  included, listed across clusters and namespaces at once, with the columns
  `kubectl get` prints, and watched: what you see is what is there now.
  Filter by any column's values, group the rows, download them as CSV,
  JSON, Markdown or YAML, or copy the `kubectl` command that lists them.
- **Topology.** Every object's tab shows what manages it and everything it
  manages in turn: a Deployment down to its pods, a Flux Kustomization down
  to what it applied, a Service to the pods it sends to.
- **Built from Kubernetes resources.** The portal's screens, list views,
  forms, navigation and themes are custom resources (`Page`, `View`, `Form`,
  `Profile`, `Theme`), designed in the built-in Studio. It comes with screens
  for Flux, Argo CD, cert-manager, Crossplane, CloudNativePG, Kyverno, the
  Gateway API, Istio and more.
- **Self-service.** Forms that create what your platform offers, with the
  YAML they'll apply shown alongside.
- **Metrics and logs.** CPU and memory from metrics-server, history from
  your Prometheus, logs followed live.
- **Port forwarding,** run locally: to a pod, a Service or a workload, on
  your machine only.
- **Sign in where a login expired.** A cluster whose `gcloud` or OpenShift
  login expired offers "Sign in" in place.
- **Tabs and keys.** The desktop app has tabs on macOS and Windows, and `?`
  lists every keyboard shortcut.

### Changed

- **One app, one version.** The desktop app is no longer an Electron app: it
  is the same binary as the CLI and the server, in your system's webview.
  One version covers the apps, the CLI and the image.

[Unreleased]: https://github.com/kubernetichq/kubernetic/compare/v5.2.0...HEAD
[5.2.0]: https://github.com/kubernetichq/kubernetic/compare/v5.1.1...v5.2.0
[5.1.1]: https://github.com/kubernetichq/kubernetic/compare/v5.1.0...v5.1.1
[5.1.0]: https://github.com/kubernetichq/kubernetic/releases/tag/v5.1.0
