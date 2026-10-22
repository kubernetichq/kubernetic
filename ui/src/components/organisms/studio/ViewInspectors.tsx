import { ArrowDown, ArrowUp, ChevronRight, Plus, Trash2, X } from "lucide-react"
import type { ActionSpec, DetailTab, ViewSpec, TopologySpec } from "@/api/idp"
import { DynamicIcon, ICON_NAMES } from "@/components/atoms/DynamicIcon"
import { SelectField } from "@/components/molecules/SelectField"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { ColumnsEditor } from "./ColumnsEditor"
import { AreaField, NameField, Section, SwitchField, TextField, YamlField } from "./fields"
import { WhereEditor } from "./QueryEditor"
import { uniqueId } from "./widgetTemplates"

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
      <TextField label="Resource" value={spec.target.resource} onChange={(resource) => onChange({ ...spec, target: { ...spec.target, resource } })} mono hint={kind ? `Lists and opens ${kind} objects.` : "No cluster in scope serves this type."} />
      {rename && <NameField value={rename.name} onChange={rename.onChange} error={rename.error} />}
      <SelectField label="Icon" value={spec.icon ?? ""} options={ICONS} onChange={(icon) => onChange({ ...spec, icon: icon || undefined })} />
    </Section>
  )
}

/** The list's columns: the type's own with some added, or the view's in their place. */
export function ListInspector({ spec, onChange }: { spec: ViewSpec; onChange: (s: ViewSpec) => void }) {
  const replacing = !!spec.columns
  return (
    <Section title="List">
      <SwitchField
        label="Replace the type's columns"
        checked={replacing}
        onChange={(on) =>
          onChange(
            on
              ? { ...spec, columns: [{ header: "Name", path: "metadata.name", format: "link", link: "$detail" }, ...(spec.extraColumns ?? [])], extraColumns: undefined }
              : { ...spec, columns: undefined },
          )
        }
      />
      <p className="text-[11px] text-muted-foreground">
        {replacing
          ? "These columns replace what kubectl get prints, and no longer follow the type. Prefer its own with columns added, unless it prints too little. The first opens the object."
          : "The list shows what kubectl get prints (the preferred way: it follows the type), and these after it: what the server can't print, such as $usage.cpu. One with the header of a column of the type's takes its place."}
      </p>
      <ColumnsEditor
        columns={(replacing ? spec.columns : spec.extraColumns) ?? []}
        optional
        onChange={(columns) => onChange(replacing ? { ...spec, columns } : { ...spec, extraColumns: columns.length ? columns : undefined })}
      />
    </Section>
  )
}

export function OverviewInspector({ spec, onChange }: { spec: ViewSpec; onChange: (s: ViewSpec) => void }) {
  return (
    <Section title="Overview">
      <p className="text-[11px] text-muted-foreground">Fields of the Overview tab's summary, before what every object has (its cluster, namespace, age).</p>
      <ColumnsEditor columns={spec.summary ?? []} onChange={(summary) => onChange({ ...spec, summary: summary.length ? summary : undefined })} />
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
    <div className="flex flex-col gap-3 border-t px-2 pt-3 pb-2">
      <div className="grid grid-cols-2 gap-2">
        <TextField label="Name" value={action.name} onChange={(name) => set({ name })} mono />
        <TextField label="Key" value={action.key} onChange={(key) => set({ key: key.slice(0, 1).toLowerCase() || undefined })} mono placeholder="none" />
      </div>
      <TextField label="Label" value={action.label} onChange={(label) => set({ label })} />
      <SelectField label="Icon" value={action.icon ?? ""} options={ICONS} onChange={(icon) => set({ icon: icon || undefined })} />
      <SwitchField label="Destructive" checked={action.destructive} onChange={(destructive) => set({ destructive })} />
      <AreaField label="Confirmation" value={action.confirm} onChange={(confirm) => set({ confirm: confirm || undefined })} rows={2} />
      <YamlField label="Patch" value={action.patch} onChange={(patch) => set({ patch: patch as ActionSpec["patch"] })} hint="A JSON merge patch of the object, templated against it ({{object…}}, {{inputs…}}, {{now}})." />
      <YamlField label="Create" value={action.create} onChange={(create) => set({ create: create as ActionSpec["create"] })} hint="Or an object to create beside it, in its namespace: of a kind config's actions.create allows." />
      <YamlField label="Inputs" value={action.inputs} onChange={(inputs) => set({ inputs: inputs as ActionSpec["inputs"] })} hint="Fields asked before it runs, read as {{inputs.<name>}}: a list of a form's fields." />
      <WhereEditor label="Offered when" where={action.when} onChange={(when) => set({ when: when.length ? when : undefined })} />
    </div>
  )
}

/** The view's actions, offered on its objects' pages and rows; one open at a time. */
export function ActionsInspector({ actions, onChange, open, onOpen }: { actions: ActionSpec[]; onChange: (a: ActionSpec[] | undefined) => void; open: number | undefined; onOpen: (i: number | undefined) => void }) {
  const set = (next: ActionSpec[]) => onChange(next.length ? next : undefined)
  const move = (i: number, d: number) => {
    const next = [...actions]
    const [a] = next.splice(i, 1)
    next.splice(i + d, 0, a)
    set(next)
    if (open === i) onOpen(i + d)
  }
  const add = () => {
    const name = uniqueId("action", new Set(actions.map((a) => a.name)))
    set([...actions, { name, label: "New action", icon: "play", confirm: "Annotate {{object.metadata.name}}?", patch: { metadata: { annotations: { "example.com/touched-at": "{{now}}" } } } }])
    onOpen(actions.length)
  }
  return (
    <Section
      title={`Actions · ${actions.length}`}
      action={
        <Button variant="ghost" size="xs" onClick={add}>
          <Plus /> Action
        </Button>
      }
    >
      <p className="text-[11px] text-muted-foreground">Offered on its objects' pages and rows. Each runs as whoever clicks it, after showing what it changes.</p>
      <div className="flex flex-col gap-1.5">
        {actions.map((a, i) => (
          <div key={i} className="rounded-md border bg-muted/30">
            <div className="flex items-center gap-1 p-1">
              <button type="button" onClick={() => onOpen(open === i ? undefined : i)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs" aria-expanded={open === i}>
                <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open === i && "rotate-90")} />
                <DynamicIcon name={a.icon ?? "play"} className="size-3.5 shrink-0" />
                <span className={cn("truncate font-medium", a.destructive && "text-destructive")}>{a.label}</span>
                {a.key && <kbd className="ml-auto rounded border px-1 font-mono text-[10px] text-muted-foreground">{a.key.toUpperCase()}</kbd>}
              </button>
              <Button variant="ghost" size="icon-xs" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
              <Button variant="ghost" size="icon-xs" aria-label="Move down" disabled={i === actions.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${a.label}`}
                onClick={() => {
                  set(actions.filter((_, j) => j !== i))
                  onOpen(undefined)
                }}
              >
                <X />
              </Button>
            </div>
            {open === i && <ActionEditor action={a} onChange={(next) => set(actions.map((x, j) => (j === i ? next : x)))} />}
          </div>
        ))}
        {!actions.length && <p className="text-xs text-muted-foreground">No actions: its objects offer only Edit and Delete.</p>}
      </div>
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
        <TextField label="Pods it sends to" value={topology.selects} onChange={(selects) => set({ selects: text(selects) })} mono placeholder="e.g. {{object.spec.selector}}" hint="Without managing them, as a Service: beneath it on dashed edges." />
        <SwitchField label="Passthrough: what's beneath shows what's above it" checked={topology.passthrough} onChange={(passthrough) => set({ passthrough })} />
        <WhereEditor label="History, stacked behind its active sibling" where={topology.history} onChange={(history) => set({ history: history.length ? history : undefined })} />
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
        <div className="grid grid-cols-2 gap-2">
          <TextField label="Label naming it" value={topology.labels?.name} onChange={(name) => set({ labels: name ? { ...topology.labels, name } : undefined })} mono />
          <TextField label="…and its namespace" value={topology.labels?.namespace} onChange={(namespace) => topology.labels && set({ labels: compact({ ...topology.labels, namespace: text(namespace) }) })} mono />
        </div>
        <TextField label="Where it applies them" value={topology.namespace} onChange={(namespace) => set({ namespace: text(namespace) })} mono placeholder="e.g. {{object.spec.targetNamespace ?? object.metadata.namespace}}" />
        <TextField label="Namespace it holds" value={topology.contains} onChange={(contains) => set({ contains: text(contains) })} mono placeholder="e.g. {{object.metadata.name}}" hint="As a Namespace: everything there that nothing there manages is beneath it." />
        <WhereEditor label="Pods it hosts, of every pod in its cluster" where={topology.hosts} onChange={(hosts) => set({ hosts: hosts.length ? hosts : undefined })} />
        <TextField label="Cluster it stands for" value={topology.nodesIn} onChange={(nodesIn) => set({ nodesIn: text(nodesIn) })} mono placeholder="e.g. {{object.metadata.name}}" hint="As a portal Cluster: that cluster's Nodes are beneath it." />
      </Section>
      <Section title="Traffic">
        <YamlField label="What it sends to" value={topology.sendsTo} onChange={(sendsTo) => set({ sendsTo: sendsTo as TopologySpec["sendsTo"] })} rows={4} hint="Its rules' backends, as an HTTPRoute's: rules, refs, kind, groups by kind, label {items, path}, and through {refs, kind}: what traffic passes first (middlewares)." />
        <YamlField label="Badges on its node" value={topology.badges} onChange={(badges) => set({ badges: badges as TopologySpec["badges"] })} rows={3} hint="Fields its node shows beside its status, each {label, path}: a route's entry points." />
      </Section>
    </div>
  )
}
