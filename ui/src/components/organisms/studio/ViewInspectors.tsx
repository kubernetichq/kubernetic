import { Trash2 } from "lucide-react"
import type { ActionSpec, Column, ColumnFormat, DetailTab, ViewSpec, TopologySpec } from "@/api/idp"
import { DynamicIcon, ICON_NAMES } from "@/components/atoms/DynamicIcon"
import { SelectField } from "@/components/molecules/SelectField"
import { Button } from "@/components/ui/button"
import { AreaField, ListField, NameField, Section, SwitchField, TextField, YamlField } from "./fields"
import { WhereEditor } from "./QueryEditor"
import { uniqueId } from "./widgetTemplates"
import { modKey } from "@/lib/platform"

const ICONS = ICON_NAMES.map((n) => ({ value: n, label: <span className="flex items-center gap-2"><DynamicIcon name={n} />{n}</span> }))

/** Leaves out what is empty, so an unset field is absent, as it was before. */
function compact<T extends object>(o: T): T | undefined {
  const kept = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && v !== false && !(Array.isArray(v) && !v.length)))
  return Object.keys(kept).length ? (kept as T) : undefined
}

export function ViewSettings({
  spec,
  onChange,
  kind,
  rename,
}: {
  spec: ViewSpec
  onChange: (s: ViewSpec) => void
  kind: string | undefined
  /** A new View's name, while it can still be given one. */
  rename?: { name: string; onChange: (name: string) => void; error?: string }
}) {
  return (
    <Section title="View">
      <TextField label="API group" value={spec.target.group} onChange={(group) => onChange({ ...spec, target: { ...spec.target, group } })} mono hint="Empty for Kubernetes' core types (pods, services)." />
      <TextField label="Resource" value={spec.target.resource} onChange={(resource) => onChange({ ...spec, target: { ...spec.target, resource } })} mono hint={spec.target.resource === "*" && kind ? "Every type of the group with no view of its own." : kind ? `Lists and opens ${kind} objects.` : "No cluster in scope serves this type."} />
      {rename && <NameField value={rename.name} onChange={rename.onChange} error={rename.error} />}
      <SelectField label="Icon" value={spec.icon ?? ""} options={ICONS} onChange={(icon) => onChange({ ...spec, icon: icon || undefined })} />
      <TextField label="Lists only" value={spec.labelSelector} onChange={(labelSelector) => onChange({ ...spec, labelSelector: labelSelector || undefined })} mono placeholder="e.g. !olm.copiedFrom" hint="A label selector its list screen asks the API server for. Empty for all." />
      <TextField
        label="Place in object search"
        value={spec.search ? String(spec.search.order) : ""}
        onChange={(v) => onChange({ ...spec, search: /\d/.test(v) ? { order: Number(v.replace(/\D/g, "")) } : undefined })}
        mono
        placeholder="e.g. 8"
        hint={`${modKey("/")} finds its objects by name, types with a lower number first. Empty: not searched.`}
      />
      <YamlField
        label="Related objects"
        value={spec.related}
        onChange={(related) => onChange({ ...spec, related: related as ViewSpec["related"] })}
        rows={3}
        hint="Objects its page reads beside it, each {name, ref, refType}: name one target at spec.scaleTargetRef, and its fields read $related.target.status.replicas, its widgets {{object.$related.target…}}. Or by its name, {name, named, refType}: a template such as {{metadata.name}}-{{status.stableRS}}."
      />
      <YamlField
        label="Newest of another type"
        value={spec.newest}
        onChange={(newest) => onChange({ ...spec, newest: newest as ViewSpec["newest"] })}
        rows={3}
        hint="The newest object that names each of this type's, each {name, group, version, resource, by}: name one run by metadata.labels[&quot;tekton.dev/pipeline&quot;], and columns read $newest.run.$status."
      />
    </Section>
  )
}

const FORMATS: { value: ColumnFormat; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "mono", label: "Monospace" },
  { value: "status", label: "Status badge" },
  { value: "age", label: "Age (counts on)" },
  { value: "number", label: "Number" },
  { value: "labels", label: "Labels" },
  { value: "link", label: "Link" },
  { value: "cluster", label: "Cluster" },
  { value: "namespace", label: "Namespace" },
  { value: "bytes", label: "Bytes (16Gi → 16 GiB)" },
  { value: "cpu", label: "CPU (cores)" },
  { value: "duration", label: "Duration (from/to)" },
  { value: "cron", label: "Cron expression" },
  { value: "nextRun", label: "Next run of a cron expression" },
  { value: "ratio", label: "Ready of wanted (2/3)" },
  { value: "countAge", label: "Count and when (14 (2m ago))" },
  { value: "image", label: "Image (name:tag)" },
  { value: "revision", label: "Revision (main · 3f2a91c)" },
  { value: "boolean", label: "Yes or no" },
]

/**
 * One column of the list, or one field of the Overview's summary: what it is
 * called, what it reads of the object and how it shows it. A list's column can
 * also be optional and filtered at first.
 */
export function ColumnInspector({ column: c, onChange, onRemove, list, first }: { column: Column; onChange: (c: Column) => void; onRemove: () => void; /** A list's column, not a summary field. */ list?: boolean; /** The first column, which opens the object and always shows. */ first?: boolean }) {
  const set = (patch: Partial<Column>) => onChange({ ...c, ...patch })
  const value = c.template ?? c.path ?? ""
  return (
    <div className="flex flex-col">
      <Section
        title={list ? "Column" : "Summary field"}
        action={
          <Button variant="ghost" size="xs" onClick={onRemove}>
            <Trash2 /> Remove
          </Button>
        }
      >
        <TextField label="Header" value={c.header} onChange={(header) => set({ header })} />
        {c.cases ? (
          <YamlField label="Cases" value={c.cases} onChange={(cases) => set({ cases: cases as Column["cases"] })} rows={8} hint="The value of the first case whose conditions (when) all match; one with none always does." />
        ) : (
        <TextField
          label="Value"
          value={value}
          onChange={(v) => set(v.includes("{{") ? { template: v, path: undefined } : { path: v, template: undefined })}
          mono
          placeholder="spec.replicas or {{template}}"
          hint={<>A path into the object (<code>status.conditions[type=Ready].status</code>, <code>$status</code>, <code>$usage.cpu</code>), or a template: <code>{"{{status.readyReplicas ?? 0}}/{{spec.replicas}}"}</code>.</>}
        />
        )}
        <SelectField label="Shown as" value={c.format ?? "text"} options={FORMATS} onChange={(format) => set({ format: format === "text" ? undefined : (format as ColumnFormat), ...(format === "link" && !c.link && !c.ref ? { link: "$detail" } : {}) })} />
        {c.format === "link" && <TextField label="Links to" value={c.link} onChange={(link) => set({ link: link || undefined })} mono placeholder="$detail, or https://{{$value}}" hint="$detail opens the object; a URL template reads the value as $value." />}
        <AreaField label="Description" value={c.description} onChange={(description) => set({ description: description || undefined })} rows={2} />
        <SelectField
          label="Align"
          value={c.align ?? "left"}
          options={[
            { value: "left", label: "Left" },
            { value: "right", label: "Right" },
          ]}
          onChange={(align) => set({ align: align === "right" ? "right" : undefined })}
        />
      </Section>
      {list && (
        <Section title="In the table">
          {first ? (
            <p className="text-[11px] text-muted-foreground">The first column opens the object and always shows.</p>
          ) : (
            <SwitchField label="Optional: off until turned on from the columns menu" checked={!!c.priority} onChange={(on) => set({ priority: on ? 1 : undefined })} />
          )}
          <ListField label="Filtered at first by" value={c.filterDefault} onChange={(values) => set({ filterDefault: values.length ? values : undefined })} hint="Values, comma-separated, as they read in its cells: the viewer can take them off." />
          {(c.path ?? "").startsWith("$usage") && <TextField label="Pods it sums" value={c.pods} onChange={(pods) => set({ pods: pods || undefined })} mono placeholder="cnpg.io/cluster={{metadata.name}}" hint="A label selector for the pods an operator runs for the row, where it has no pod selector of its own." />}
        </Section>
      )}
      {(c.format === "status" || c.format === "ratio") && (
        <Section title="Status">
          <YamlField label="Intents" value={c.intents} onChange={(intents) => set({ intents: intents as Column["intents"] })} rows={3} hint="Values and how they read: good, warning, critical, info, neutral." />
        </Section>
      )}
    </div>
  )
}

/** One of the type's own columns, which the view follows: customized, the view's column takes its place. */
export function TypeColumnInspector({ column, onCustomize }: { column: Column; onCustomize: () => void }) {
  return (
    <Section title="The type's column">
      <p className="text-xs">
        <span className="font-medium">{column.header}</span> is what <code>kubectl get</code> prints, which the list follows as the type changes.
      </p>
      <p className="font-mono text-[11px] break-all text-muted-foreground">{column.template ?? column.path ?? column.cases?.map((x) => x.value).join(", ")}</p>
      <Button size="sm" variant="outline" className="self-start" onClick={onCustomize}>
        Customize
      </Button>
      <p className="text-[11px] text-muted-foreground">Adds a column of the same header to the view, which takes this one's place: a capacity with its used meter, say.</p>
    </Section>
  )
}

/** The Overview, picked: what the view puts on it. */
export function OverviewInspector() {
  return (
    <Section title="Overview">
      <p className="text-xs text-muted-foreground">Every object's first tab, unless the view places a tab of its own first. It has the view's summary fields, then what every object has, then the view's widgets (a Node's pods), then the object's conditions.</p>
      <p className="text-xs text-muted-foreground">Click a field or a widget to edit it; + Field adds a field, and the left adds widgets.</p>
    </Section>
  )
}

export function TabInspector({ tab, tabs, onChange, onRemove }: { tab: DetailTab; tabs: DetailTab[]; onChange: (t: DetailTab) => void; onRemove: () => void }) {
  const taken = tabs.some((t) => t !== tab && t.id === tab.id)
  return (
    <div className="flex flex-col">
      <Section
        title="Tab"
        action={
          <Button variant="ghost" size="xs" onClick={onRemove}>
            <Trash2 /> Remove
          </Button>
        }
      >
        <TextField label="ID" value={tab.id} onChange={(id) => onChange({ ...tab, id })} mono hint={taken ? <span className="text-destructive">Another tab has this ID.</span> : tab.id === "topology" ? "Replaces every object's Topology tab, right after Overview." : undefined} />
        <TextField label="Label" value={tab.label} onChange={(label) => onChange({ ...tab, label })} />
        <SelectField
          label="Placement"
          value={tab.placement ?? "first"}
          options={[
            { value: "first", label: "Before Overview, opening first" },
            { value: "afterOverview", label: "After Overview" },
          ]}
          onChange={(placement) => onChange({ ...tab, placement: placement === "afterOverview" ? "afterOverview" : undefined })}
        />
      </Section>
      <Section title="Bindings">
        <p className="text-[11px] text-muted-foreground">Widgets read the object shown as:</p>
        <ul className="flex flex-col gap-1 font-mono text-[10.5px] text-muted-foreground">
          <li>{"{{object.metadata.name}}"}</li>
          <li>{"{{object.metadata.namespace}}"}</li>
          <li>{"{{object.$cluster}}"}</li>
          <li>{"{{object.spec…}}"}</li>
        </ul>
      </Section>
    </div>
  )
}

export function newTab(tabs: DetailTab[]): DetailTab {
  return { id: uniqueId("tab", new Set(tabs.map((t) => t.id))), label: "New tab", placement: "afterOverview", widgets: [] }
}

function ActionEditor({ action, onChange }: { action: ActionSpec; onChange: (a: ActionSpec) => void }) {
  // Name and label stay while they're typed again, empty.
  const set = (patch: Partial<ActionSpec>) => {
    const next = { ...action, ...patch }
    onChange({ ...compact(next), name: next.name, label: next.label })
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2">
        <TextField label="Name" value={action.name} onChange={(name) => set({ name })} mono />
        <TextField label="Key" value={action.key} onChange={(key) => set({ key: key.slice(0, 1).toLowerCase() || undefined })} mono placeholder="none" />
      </div>
      <TextField label="Label" value={action.label} onChange={(label) => set({ label })} />
      <SelectField label="Icon" value={action.icon ?? ""} options={ICONS} onChange={(icon) => set({ icon: icon || undefined })} />
      <SwitchField label="Destructive" checked={action.destructive} onChange={(destructive) => set({ destructive })} />
      <SwitchField label="Main button while offered" checked={action.primary} onChange={(primary) => set({ primary })} />
      <AreaField label="Confirmation" value={action.confirm} onChange={(confirm) => set({ confirm: confirm || undefined })} rows={2} />
      <YamlField label="Patch" value={action.patch} onChange={(patch) => set({ patch: patch as ActionSpec["patch"] })} hint="A JSON merge patch of the object, templated against it ({{object…}}, {{inputs…}}, {{now}})." />
      <YamlField label="Status patch" value={action.status} onChange={(status) => set({ status: status as ActionSpec["status"] })} hint="A merge patch of its status, sent first, for a controller told what to do there. It needs patch on the type's status subresource." />
      <YamlField
        label="Replace"
        value={action.replace}
        onChange={(replace) => set({ replace: replace as ActionSpec["replace"] })}
        hint={'A field set whole to that of an object an input picks: { path: spec.template, with: "{{picked.<input>.spec.template}}", without: [paths left out] }.'}
      />
      <YamlField
        label="Share"
        value={action.share}
        onChange={(share) => set({ share: share as ActionSpec["share"] })}
        hint={'100 shared out anew among a list, the others keeping their proportion: { path: spec.traffic, amount: percent, to: { revisionName: "{{inputs.revision}}" }, give: "{{inputs.percent}}" }.'}
      />
      <YamlField
        label="Before"
        value={action.before}
        onChange={(before) => set({ before: before as ActionSpec["before"] })}
        hint="Other objects to annotate first, in order, each { ref: { group, kind, namespace, name }, annotations, when }: templated as the patch is."
      />
      <YamlField label="Create" value={action.create} onChange={(create) => set({ create: create as ActionSpec["create"] })} hint="Or an object to create beside it, in its namespace: of a kind config's actions.create allows." />
      <YamlField label="Form" value={action.form} onChange={(form) => set({ form: form as ActionSpec["form"] })} hint="Or a Form to open, {name, values}, its fields filled in from the object: values are templates of it." />
      {(action.create || action.open) && (
        <TextField label="Open link at" value={action.open} onChange={(open) => set({ open: open || undefined })} mono placeholder="e.g. status.downloadURL" hint="Where a controller answers with a link, on what Create made: offered to open once it is there." />
      )}
      <YamlField label="Inputs" value={action.inputs} onChange={(inputs) => set({ inputs: inputs as ActionSpec["inputs"] })} hint="Fields asked before it runs, read as {{inputs.<name>}}: a list of a form's fields." />
      <WhereEditor label="Offered when" where={action.when} onChange={(when) => set({ when: when.length ? when : undefined })} />
    </div>
  )
}

/** One of the view's actions, offered on its objects' pages and rows. */
export function ActionInspector({ action, onChange, onRemove }: { action: ActionSpec; onChange: (a: ActionSpec) => void; onRemove: () => void }) {
  return (
    <Section
      title="Action"
      action={
        <Button variant="ghost" size="xs" onClick={onRemove}>
          <Trash2 /> Remove
        </Button>
      }
    >
      <p className="text-[11px] text-muted-foreground">Runs as whoever clicks it, after showing exactly what it changes.</p>
      <ActionEditor action={action} onChange={onChange} />
    </Section>
  )
}

/** How the type's objects relate to others, beyond `ownerReferences`. */
export function TopologyInspector({ topology = {}, onChange }: { topology: TopologySpec | undefined; onChange: (t: TopologySpec | undefined) => void }) {
  const set = (patch: Partial<TopologySpec>) => onChange(compact({ ...topology, ...patch }))
  const text = (v: string) => v || undefined
  return (
    <div className="flex flex-col">
      <Section title="Topology">
        <p className="text-[11px] text-muted-foreground">
          The Topology tab follows <code>ownerReferences</code> by itself. Say here what else its objects manage: nothing selects by owner, so a type that runs pods names them. Templated against the object as <code>{"{{object}}"}</code>.
        </p>
        <TextField label="Pods it runs" value={topology.pods} onChange={(pods) => set({ pods: text(pods) })} mono placeholder="e.g. {{object.spec.selector.matchLabels}}" />
        <YamlField label="…and what tells them apart" value={topology.podGroups} onChange={(podGroups) => set({ podGroups: podGroups as TopologySpec["podGroups"] })} rows={2} hint="Where each runs something else (a workflow's steps), {by: a path in a pod, kind: Step}: the Logs tab lists each by itself." />
        <YamlField label="Its steps" value={topology.steps} onChange={(steps) => set({ steps: steps as TopologySpec["steps"] })} rows={4} hint="Steps it keeps in its status, drawn in order in place of its pods, {path: status.nodes, next: children, name: displayName, kind: type, by: a pod's path to its step's ID}." />
        <TextField label="Pods it sends to" value={topology.selects} onChange={(selects) => set({ selects: text(selects) })} mono placeholder="e.g. {{object.spec.selector}}" hint="Without managing them, as a Service: beneath it on dashed edges." />
        <TextField label="What it scales" value={topology.scales} onChange={(scales) => set({ scales: text(scales) })} mono placeholder="e.g. spec.scaleTargetRef" hint="A path to the workload it names: beneath it on a dashed edge, with what that runs." />
        <SwitchField label="Passthrough: what's beneath shows what's above it" checked={topology.passthrough} onChange={(passthrough) => set({ passthrough })} />
        <SwitchField label="Skipped: what's beneath goes under its owner instead" checked={topology.skipped} onChange={(skipped) => set({ skipped })} />
        <WhereEditor label="History, stacked behind its active sibling" where={topology.history} onChange={(history) => set({ history: history.length ? history : undefined })} />
        <WhereEditor label="Finished, stacked together" where={topology.finished} onChange={(finished) => set({ finished: finished.length ? finished : undefined })} />
        <YamlField label="Order among siblings" value={topology.order} onChange={(order) => set({ order: order as TopologySpec["order"] })} rows={3} hint="Before their names, each {path, first: [values that lead], descending}: a Job's running ones first, then the newest." />
      </Section>
      <Section title="What it applies">
        <TextField label="Resources it lists" value={topology.resources} onChange={(resources) => set({ resources: text(resources) })} mono placeholder="e.g. status.inventory.entries" />
        <SelectField
          label="Each named as"
          value={topology.entries ?? ""}
          options={[
            { value: "", label: "Unset" },
            { value: "reference", label: "reference: {apiVersion, kind, namespace, name}" },
            { value: "flux", label: "flux: Flux's inventory ids" },
          ]}
          onChange={(entries) => set({ entries: (entries || undefined) as TopologySpec["entries"] })}
        />
        <TextField label="Cluster they are in" value={topology.cluster} onChange={(cluster) => set({ cluster: text(cluster) })} mono placeholder="e.g. spec.destination.name ?? spec.destination.server" hint="A path to its name or its API server's URL, where it may not be the object's own." />
        <YamlField label="Badges on each" value={topology.resourceBadges} onChange={(resourceBadges) => set({ resourceBadges: resourceBadges as TopologySpec["resourceBadges"] })} rows={3} hint="Read from its entry in the list, each {label, path, format: status}: whether it is in sync." />
        <div className="grid grid-cols-2 gap-2">
          <TextField label="Label naming it" value={topology.labels?.name} onChange={(name) => set({ labels: name ? { ...topology.labels, name } : undefined })} mono />
          <TextField label="…and its namespace" value={topology.labels?.namespace} onChange={(namespace) => topology.labels && set({ labels: compact({ ...topology.labels, namespace: text(namespace) }) })} mono />
        </div>
        <YamlField label="Annotation naming it" value={topology.annotation} onChange={(annotation) => set({ annotation: annotation as TopologySpec["annotation"] })} rows={3} hint="Where no label does, {key, pattern, namespace}: a regular expression with the groups name and, where it says them, namespace, ofKind and ofName; namespace, where it is otherwise." />
        <TextField label="Where it applies them" value={topology.namespace} onChange={(namespace) => set({ namespace: text(namespace) })} mono placeholder="e.g. {{object.spec.targetNamespace ?? object.metadata.namespace}}" />
        <YamlField label="Its own types beneath it" value={topology.children} onChange={(children) => set({ children: children as TopologySpec["children"] })} rows={4} hint="Custom resources, each {group, resource}: by their owner, or by, the path in them to its name; named, the path in it to theirs; newest, the path to when one began, stacks the older; holds, kept but not managed." />
        <TextField label="Namespace it holds" value={topology.contains} onChange={(contains) => set({ contains: text(contains) })} mono placeholder="e.g. {{object.metadata.name}}" hint="As a Namespace: everything there that nothing there manages is beneath it." />
        <WhereEditor label="Pods it hosts, of every pod in its cluster" where={topology.hosts} onChange={(hosts) => set({ hosts: hosts.length ? hosts : undefined })} />
        <TextField label="Cluster it stands for" value={topology.nodesIn} onChange={(nodesIn) => set({ nodesIn: text(nodesIn) })} mono placeholder="e.g. {{object.metadata.name}}" hint="As a portal Cluster: that cluster's Nodes are beneath it." />
      </Section>
      <Section title="Traffic">
        <YamlField label="What it sends to" value={topology.sendsTo} onChange={(sendsTo) => set({ sendsTo: sendsTo as TopologySpec["sendsTo"] })} rows={4} hint="Its rules' backends, as an HTTPRoute's: rules, refs, kind, groups by kind, label {items, path}, and through {refs, kind}: what traffic passes first (middlewares)." />
        <YamlField label="Badges on its node" value={topology.badges} onChange={(badges) => set({ badges: badges as TopologySpec["badges"] })} rows={3} hint="Fields its node shows beside its status, each {label, path, format: status}: a route's entry points." />
      </Section>
    </div>
  )
}
