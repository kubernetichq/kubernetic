import { useState } from "react"
import { useClusters, useForms, useView } from "@/api/idpHooks"
import type { Intent, MeterThreshold, PageSpec, StatWidget as StatWidgetSpec, DetailWidget, TableWidget, Widget } from "@/api/idp"
import { ICON_NAMES } from "@/components/atoms/DynamicIcon"
import { SelectField, type SelectOption } from "@/components/molecules/SelectField"
import { defaultSource, metricsSources, SOURCE_NAME } from "@/lib/metricsSource"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { ColumnsEditor } from "./ColumnsEditor"
import { AreaField, Field, ListField, RequiresField, Section, SwitchField, TextField, YamlField } from "./fields"
import { QueryEditor, WhereEditor } from "./QueryEditor"

const WIDTHS = [3, 4, 6, 8, 12]

/**
 * Which of a cluster's Prometheuses a chart asks: every name the fleet's
 * Clusters give an entry of their `spec.metrics`, the default marked so. A
 * chart that names none asks each cluster's default, which shows as picked
 * when the fleet's default is one name; picking that one names none, so the
 * chart keeps following the default. A name no cluster has (yet) can still
 * be typed, and one set already stays listed, saying so: a cluster without
 * it answers from its default.
 */
function MetricsSourceField({ value, onChange }: { value: string | undefined; onChange: (source: string | undefined) => void }) {
  const { clusters } = useClusters()
  const names = new Set<string>()
  // Names that are a cluster's default, and those that are an entry and not its default somewhere.
  const defaults = new Set<string>()
  const notDefault = new Set<string>()
  for (const c of clusters) {
    const list = metricsSources(c.spec.metrics)
    const d = defaultSource(list)
    for (const s of list) {
      if (!s.name) continue
      names.add(s.name)
      if (s === d) defaults.add(s.name)
      else notDefault.add(s.name)
    }
  }
  // The default as one name: the same on every cluster, and nowhere anything else.
  const theDefault = defaults.size === 1 && ![...defaults].some((n) => notDefault.has(n)) ? [...defaults][0] : undefined
  const entry = (name: string, known: boolean): SelectOption => ({
    value: name,
    label: (
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate font-mono">{name}</span>
        {defaults.has(name) && <span className="shrink-0 text-muted-foreground">Default</span>}
        {!known && <span className="shrink-0 text-muted-foreground">no cluster has it</span>}
      </span>
    ),
  })
  const options: SelectOption[] = [
    ...[...names].sort((a, b) => a.localeCompare(b)).map((name) => entry(name, true)),
    ...(value && !names.has(value) ? [entry(value, false)] : []),
  ]
  return (
    <div className="flex flex-col gap-1">
      <SelectField
        label="Prometheus"
        value={value ?? theDefault ?? ""}
        options={options}
        placeholder="Default"
        onChange={(v) => onChange(v && v !== theDefault ? v : undefined)}
        custom={(typed) => (SOURCE_NAME.test(typed) ? entry(typed, false) : null)}
      />
      <p className="text-[11px] text-muted-foreground">Which of each cluster's Prometheuses (its Cluster's spec.metrics). A cluster without the one picked answers from its default.</p>
    </div>
  )
}
const INTENTS: Intent[] = ["neutral", "good", "warning", "critical"]

const METER_INTENTS: Intent[] = ["good", "info", "warning", "critical", "neutral"]
const GRADED: MeterThreshold[] = [
  { atLeast: 100, intent: "good" },
  { atLeast: 80, intent: "warning" },
  { atLeast: 0, intent: "critical" },
]

/** Meter color: one intent, or percentage thresholds. */
function MeterEditor({ meter, onChange }: { meter: StatWidgetSpec["meter"]; onChange: (m: StatWidgetSpec["meter"]) => void }) {
  const graded = Array.isArray(meter)
  return (
    <div className="flex flex-col gap-1.5">
      <SelectField
        label="Meter color"
        value={graded ? "graded" : (meter ?? "good")}
        options={[...METER_INTENTS.map((i) => ({ value: i, label: i })), { value: "graded", label: "graded by %" }]}
        onChange={(v) => onChange(v === "graded" ? GRADED : v === "good" ? undefined : (v as Intent))}
      />
      {graded &&
        meter.map((t, i) => (
          <div key={i} className="flex items-center gap-1.5 text-xs">
            <span className="text-muted-foreground">≥</span>
            <Input
              type="number"
              min={0}
              max={100}
              value={t.atLeast}
              onChange={(e) => onChange(meter.map((m, j) => (j === i ? { ...m, atLeast: Number(e.target.value) } : m)))}
              className="h-7 w-16 text-xs"
              aria-label="Percentage"
            />
            <span className="text-muted-foreground">%</span>
            <SelectField className="flex-1" value={t.intent} options={METER_INTENTS.map((x) => ({ value: x, label: x }))} onChange={(v) => onChange(meter.map((m, j) => (j === i ? { ...m, intent: v as Intent } : m)))} />
          </div>
        ))}
    </div>
  )
}

function ActionsPicker({ widget, onChange }: { widget: Extract<Widget, { type: "table" }>; onChange: (w: Widget) => void }) {
  const view = useView(widget.query.group, widget.query.resource)
  // Edit and delete are built in: every type has them, gated by the user's permissions.
  const actions = [...(view?.spec.actions ?? []), { name: "edit", label: "Edit" }, { name: "delete", label: "Delete" }]
  const selected = new Set(widget.actions ?? [])
  return (
    <div className="flex flex-col gap-1.5">
      {actions.map((a) => (
        <label key={a.name} className="flex items-center gap-2 text-xs">
          <Checkbox
            checked={selected.has(a.name)}
            onCheckedChange={(c) => {
              const next = new Set(selected)
              if (c) next.add(a.name)
              else next.delete(a.name)
              onChange({ ...widget, actions: [...next] })
            }}
          />
          {a.label} <span className="font-mono text-[10px] text-muted-foreground">{a.name}</span>
        </label>
      ))}
    </div>
  )
}

/** A table's columns: its type's View's, unless customized for the page. */
function TableColumns({ widget, onChange }: { widget: Extract<Widget, { type: "table" }>; onChange: (w: Widget) => void }) {
  const view = useView(widget.query.group, widget.query.resource)
  const source = view ? `view “${view.metadata.name}”` : "type's printer columns"
  const link = "self-start text-[11px] text-primary hover:underline"
  if (!widget.columns)
    return (
      <div className="flex flex-col gap-1.5">
        <p className="text-[11px] text-muted-foreground">From the {source}, following its changes.</p>
        <button type="button" className={link} onClick={() => onChange({ ...widget, columns: view?.spec.columns ?? [{ header: "Name", path: "metadata.name", format: "link", link: "$detail" }] })}>
          Customize for this page
        </button>
      </div>
    )
  return (
    <div className="flex flex-col gap-2">
      <ColumnsEditor columns={widget.columns} onChange={(columns) => onChange({ ...widget, columns })} optional />
      <button type="button" className={link} onClick={() => onChange({ ...widget, columns: undefined })}>
        Use the {source}
      </button>
    </div>
  )
}

/** Which clickable stats/charts on the page narrow this widget. */
function FilterByPicker({ widget, page, onChange }: { widget: Extract<Widget, { type: "table" | "cards" }>; page: PageSpec; onChange: (w: Widget) => void }) {
  const sources = page.widgets.filter((w) => (w.type === "stat" && w.selectable && w.where?.length) || (w.type === "chart" && w.selectable))
  if (!sources.length) return <p className="text-[11px] text-muted-foreground">No clickable stats or charts on this page yet. Turn on “Click to filter” on one.</p>
  const selected = new Set(widget.filterBy ?? [])
  return (
    <div className="flex flex-col gap-1.5">
      {sources.map((w) => (
        <label key={w.id} className="flex items-center gap-2 text-xs">
          <Checkbox
            checked={selected.has(w.id)}
            onCheckedChange={(c) => {
              const next = new Set(selected)
              if (c) next.add(w.id)
              else next.delete(w.id)
              onChange({ ...widget, filterBy: next.size ? [...next] : undefined })
            }}
          />
          {w.title ?? w.id} <span className="font-mono text-[10px] text-muted-foreground">{w.type}</span>
        </label>
      ))}
      <p className="text-[11px] text-muted-foreground">Their filters must use paths that exist on {widget.query.resource}.</p>
    </div>
  )
}

/** Edits the selected widget. Every change is a change to the Page CR's spec. */
export function WidgetInspector({ widget, page, onChange }: { widget: Widget; page: PageSpec; onChange: (w: Widget) => void }) {
  const { forms } = useForms()
  const set = (patch: Partial<Widget>) => onChange({ ...widget, ...patch } as Widget)
  const tables = page.widgets.filter((w) => w.type === "table" && w.rowClick === "select" && w.id !== widget.id).map((w) => w.id)
  const hasQuery = widget.type === "stat" || widget.type === "table" || widget.type === "chart" || widget.type === "cards" || widget.type === "logs"
  // The ID commits only when set and unused: typing through another widget's id must never make two widgets share it.
  const [idText, setIdText] = useState(widget.id)
  const idTaken = (id: string) => page.widgets.some((w) => w.id === id && w !== widget)
  const idProblem = !idText ? "An ID is required." : idTaken(idText) ? `Another widget is already “${idText}”.` : undefined

  return (
    <div className="flex flex-col">
      <Section title={`${widget.type} widget`}>
        <TextField
          label="ID"
          value={idText}
          onChange={(v) => {
            const id = v.replace(/[^a-z0-9-]/gi, "-").toLowerCase()
            setIdText(id)
            if (id && !idTaken(id)) set({ id })
          }}
          onBlur={() => setIdText(widget.id)}
          mono
          hint={idProblem ? <span className="text-destructive">{idProblem}</span> : <>Bind to it as <code className="font-mono">{`{{widgets.${widget.id}…}}`}</code></>}
        />
        {widget.type !== "filter" && <TextField label="Title" value={widget.title} onChange={(v) => set({ title: v || undefined })} />}
        {widget.type !== "filter" && widget.type !== "markdown" && <TextField label="Description" value={widget.description} onChange={(v) => set({ description: v || undefined })} />}
        <Field label="Width (of 12 columns)">
          <ToggleGroup type="single" variant="outline" size="sm" value={String(widget.colSpan)} onValueChange={(v) => v && set({ colSpan: Number(v) })}>
            {WIDTHS.map((w) => (
              <ToggleGroupItem key={w} value={String(w)} className="px-2.5 text-xs">
                {w}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
        <RequiresField value={widget.requires} onChange={(requires) => set({ requires })} hint="Left out of the page until a cluster serves each of these types." />
        {hasQuery && <SwitchField label="Hide when the viewer may not list it" checked={widget.hideWhenForbidden} onChange={(v) => set({ hideWhenForbidden: v || undefined })} />}
      </Section>

      {hasQuery && (
        <Section title="Data">
          <QueryEditor query={widget.query} onChange={(query) => set({ query })} />
        </Section>
      )}

      {widget.type === "stat" && (
        <Section title="Stat">
          <WhereEditor label="Count only objects where" where={widget.where} onChange={(where) => set({ where })} />
          <TextField label="Sum" value={widget.sum} mono placeholder="status.capacity.cpu" onChange={(sum) => set({ sum: sum || undefined, unit: sum ? widget.unit : undefined })} hint="A quantity to add up over the objects instead of counting them." />
          {widget.sum && (
            <SelectField
              label="Unit"
              value={widget.unit ?? ""}
              options={[
                { value: "", label: "Number" },
                { value: "cpu", label: "CPU (cores)" },
                { value: "bytes", label: "Bytes" },
              ]}
              onChange={(unit) => set({ unit: (unit || undefined) as typeof widget.unit })}
            />
          )}
          <SwitchField label="Show total (x / y)" checked={widget.showTotal} onChange={(showTotal) => set({ showTotal })} />
          {widget.showTotal && <MeterEditor meter={widget.meter} onChange={(meter) => set({ meter })} />}
          <SelectField label="Icon" value={widget.icon ?? ""} options={[{ value: "", label: "None" }, ...ICON_NAMES.map((n) => ({ value: n, label: n }))]} onChange={(icon) => set({ icon: icon || undefined })} />
          <SelectField label="Intent when non-zero" value={widget.intentWhenNonZero ?? "neutral"} options={INTENTS.map((i) => ({ value: i, label: i }))} onChange={(v) => set({ intentWhenNonZero: v === "neutral" ? undefined : (v as Intent) })} />
          <SwitchField label="Click to filter tables" checked={widget.selectable} onChange={(selectable) => set({ selectable })} />
          {widget.selectable && !widget.where?.length && <p className="text-[11px] text-status-critical">Add a condition above: a stat filters by its “where”.</p>}
          {widget.selectable && !!widget.where?.length && <p className="text-[11px] text-muted-foreground">Tables that list “{widget.id}” in Filtered by show only these objects while it's selected.</p>}
        </Section>
      )}

      {widget.type === "stat" && (
        <Section title="Trend">
          <AreaField
            label="PromQL"
            value={widget.trend?.query ?? ""}
            rows={3}
            onChange={(query) => set({ trend: query ? { ...widget.trend, query } : undefined })}
          />
          {widget.trend && (
            <>
              <TextField label="Title" value={widget.trend.title} placeholder={`${widget.title ?? widget.id} over time`} onChange={(title) => set({ trend: { ...widget.trend!, title: title || undefined } })} hint="What it draws, where that isn't what the stat counts: Backups completed a day." />
              <TextField label="Cluster" value={widget.trend.cluster} mono placeholder={widget.query.cluster} onChange={(cluster) => set({ trend: { ...widget.trend!, cluster: cluster || undefined } })} hint="Whose Prometheus answers. Default: the query's cluster; * sums every cluster with monitoring." />
              <MetricsSourceField value={widget.trend.source} onChange={(source) => set({ trend: { ...widget.trend!, source } })} />
              <SelectField
                label="Style"
                value={widget.trend.style ?? "area"}
                options={[
                  { value: "area", label: "Area" },
                  { value: "bars", label: "Bars (a histogram)" },
                ]}
                onChange={(style) => set({ trend: { ...widget.trend!, style: style === "area" ? undefined : (style as "bars") } })}
              />
            </>
          )}
          <p className="text-[11px] text-muted-foreground">
            Drawn behind the number over the top bar's time range, its series summed. Reads <code>{"{{range.rate}}"}</code> and <code>{"{{range.step}}"}</code>; values are escaped for PromQL strings.
          </p>
        </Section>
      )}

      {widget.type === "capacity" && (
        <Section title="Capacity">
          <SelectField label="Resource" value={widget.resource} options={[{ value: "cpu", label: "CPU" }, { value: "memory", label: "Memory" }]} onChange={(resource) => set({ resource: resource as typeof widget.resource })} />
          <SelectField
            label="Nodes"
            value={widget.node ?? ""}
            options={[{ value: "", label: "All nodes in scope" }, ...tables.map((id) => ({ value: `{{widgets.${id}.selectedRow}}`, label: `the selected row of table “${id}”` }))]}
            onChange={(node) => set({ node: node || undefined })}
          />
          <p className="text-[11px] text-muted-foreground">Namespace, label selector and filter pick which pods count; then “used” is those pods' own, and nothing shows as available.</p>
          <QueryEditor
            fixedType
            query={{ cluster: widget.cluster ?? "{{scope.cluster}}", namespace: widget.namespace, labelSelector: widget.labelSelector, where: widget.where, group: "", version: "v1", resource: "pods" }}
            onChange={(q) => set({ cluster: q.cluster === "{{scope.cluster}}" ? undefined : q.cluster, namespace: q.namespace, labelSelector: q.labelSelector, where: q.where })}
          />
        </Section>
      )}

      {widget.type === "table" && (
        <>
          <Section title="Columns">
            <TableColumns widget={widget} onChange={onChange} />
          </Section>
          <Section title="Behaviour">
            <SelectField
              label="Clicking a row"
              value={widget.rowClick ?? ""}
              options={[
                { value: "", label: "Does nothing" },
                { value: "select", label: "Selects it (publishes selectedRow)" },
                { value: "details", label: "Opens its details in a side sheet" },
              ]}
              onChange={(v) => set({ rowClick: (v || undefined) as TableWidget["rowClick"] })}
            />
            <SwitchField label="Search box" checked={widget.search} onChange={(search) => set({ search })} />
            <TextField label="Rows shown" value={String(widget.pageSize ?? 10)} onChange={(v) => set({ pageSize: Number(v) || 10 })} />
            <TextField
              label="Group rows by (path)"
              value={widget.groupBy}
              onChange={(groupBy) => set({ groupBy: groupBy || undefined })}
              mono
              hint="At first; viewers pick another column, or none, from the table's menu. e.g. $status, metadata.namespace"
            />
            <YamlField label="Order rows by" value={widget.order} onChange={(order) => set({ order: order as TableWidget["order"] })} rows={3} hint="At first, each {path, first: [values that lead], descending}; unset, by name. e.g. - { path: $status, first: [Running] }" />
            <TextField label="Empty text" value={widget.emptyText} onChange={(v) => set({ emptyText: v || undefined })} />
            <SwitchField label="Hide the card while it lists nothing" checked={widget.hideWhenEmpty} onChange={(v) => set({ hideWhenEmpty: v || undefined })} />
            <SwitchField label="“New” button (the type's form, else YAML)" checked={widget.create} onChange={(create) => set({ create: create || undefined })} />
            <Field label="Row actions">
              <ActionsPicker widget={widget} onChange={onChange} />
            </Field>
            <Field label="Filtered by (click-to-filter stats and charts)">
              <FilterByPicker widget={widget} page={page} onChange={onChange} />
            </Field>
          </Section>
        </>
      )}

      {widget.type === "chart" && (
        <Section title="Chart">
          <SelectField label="Kind" value={widget.chart} options={[{ value: "bar", label: "Bars" }, { value: "stacked", label: "Stacked bar" }]} onChange={(chart) => set({ chart: chart as "bar" | "stacked" })} />
          <TextField label="Group by (path)" value={widget.groupBy} onChange={(groupBy) => set({ groupBy })} mono hint="e.g. $status, $cluster, spec.storageClassName" />
          <SwitchField label="Click to filter tables" checked={widget.selectable} onChange={(selectable) => set({ selectable })} />
          {widget.selectable && (
            <p className="text-[11px] text-muted-foreground">
              Tables that list “{widget.id}” in Filtered by show only objects whose <code className="font-mono">{widget.groupBy}</code> matches the clicked group.
              The value is also available as <code className="font-mono">{`{{widgets.${widget.id}.value}}`}</code>.
            </p>
          )}
        </Section>
      )}

      {widget.type === "cards" && (
        <Section title="Card">
          {(["title", "subtitle", "status", "icon"] as const).map((k) => (
            <TextField key={k} label={`${k[0].toUpperCase()}${k.slice(1)} (path)`} value={widget.card[k]} onChange={(v) => set({ card: { ...widget.card, [k]: v || undefined } as typeof widget.card })} mono />
          ))}
          <TextField label="Link" value={widget.card.link} onChange={(v) => set({ card: { ...widget.card, link: v || undefined } })} mono hint="$detail, or a URL template like /explore/{{metadata.name}}" />
          <Field label="Filtered by">
            <FilterByPicker widget={widget} page={page} onChange={onChange} />
          </Field>
          <SwitchField label="Search box" checked={widget.search} onChange={(search) => set({ search: search || undefined })} />
          <TextField label="Group by (path)" value={widget.groupBy} onChange={(groupBy) => set({ groupBy: groupBy || undefined })} mono hint="A heading per value. e.g. spec.category" />
          <YamlField label="Order cards by" value={widget.order} onChange={(order) => set({ order: order as typeof widget.order })} rows={3} hint="Each {path, first: [values that lead], descending}; unset, by name. Groups come as their first card does." />
        </Section>
      )}

      {widget.type === "filter" && (
        <Section title="Filter">
          <SelectField label="Control" value={widget.control} options={["select", "text"].map((c) => ({ value: c, label: c }))} onChange={(control) => set({ control: control as typeof widget.control })} />
          <TextField label="Label" value={widget.label} onChange={(label) => set({ label })} />
          <TextField label="Default" value={widget.default} onChange={(v) => set({ default: v })} mono />
          <SwitchField label="Offer “All”" checked={widget.allowAll} onChange={(allowAll) => set({ allowAll })} />
          <SwitchField label="Remember in this browser" checked={widget.remember} onChange={(remember) => set({ remember })} />
          {widget.control === "select" && <TextField label="Options (comma-separated)" value={widget.options?.join(", ")} onChange={(v) => set({ options: v.split(",").map((s) => s.trim()).filter(Boolean) })} />}
          <p className="text-[11px] text-muted-foreground">
            Other widgets read it as <code className="font-mono">{`{{widgets.${widget.id}.value}}`}</code>. Cluster and namespace are the top bar's: <code className="font-mono">{"{{scope.cluster}}"}</code>, <code className="font-mono">{"{{scope.namespace ?? ''}}"}</code>.
          </p>
        </Section>
      )}

      {widget.type === "timeseries" && (
        <Section title="Time series">
          <TextField label="Cluster" value={widget.cluster} onChange={(cluster) => set({ cluster })} mono hint="Whose Prometheus answers, e.g. {{object.$cluster}} on a detail tab." />
          <SwitchField label="Hide the card while no cluster it asks has monitoring" checked={widget.hideWhenUnmonitored} onChange={(v) => set({ hideWhenUnmonitored: v || undefined })} />
          <SwitchField label="Hide the card while its queries return nothing" checked={widget.hideWhenEmpty} onChange={(v) => set({ hideWhenEmpty: v || undefined })} />
          <MetricsSourceField value={widget.source} onChange={(source) => set({ source })} />
          <SelectField
            label="Unit"
            value={widget.unit}
            options={[
              { value: "cpu", label: "CPU (cores)" },
              { value: "bytes", label: "Bytes" },
              { value: "bytesPerSecond", label: "Bytes a second" },
              { value: "seconds", label: "Seconds (a duration)" },
              { value: "ratio", label: "Ratio (as %)" },
              { value: "number", label: "Number" },
            ]}
            onChange={(unit) => set({ unit: unit as typeof widget.unit })}
          />
          {widget.series.map((s, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-md border p-2">
              <AreaField label={`Query ${i + 1}`} value={s.query} rows={4} onChange={(query) => set({ series: widget.series.map((x, j) => (j === i ? { ...x, query } : x)) })} />
              <TextField label="Legend" value={s.legend} mono placeholder="{{metric.container}}" onChange={(legend) => set({ series: widget.series.map((x, j) => (j === i ? { ...x, legend: legend || undefined } : x)) })} />
              <WhereEditor label="Asked only where" where={s.when} onChange={(when) => set({ series: widget.series.map((x, j) => (j === i ? { ...x, when: when.length ? when : undefined } : x)) })} />
            </div>
          ))}
          <p className="text-[11px] text-muted-foreground">
            Queries read <code>{"{{range.rate}}"}</code>, <code>{"{{range.step}}"}</code> and, with a pods query (in the YAML), <code>{"{{pods}}"}</code>. Values are escaped for PromQL strings. References and more queries: the YAML.
          </p>
        </Section>
      )}

      {widget.type === "logs" && (
        <Section title="Log">
          <TextField label="Container" value={widget.container} onChange={(v) => set({ container: v || undefined })} mono placeholder="the first" />
          <WhereEditor label="Only lines where" where={widget.lines} onChange={(lines) => set({ lines: lines.length ? lines : undefined })} />
          <p className="text-[11px] text-muted-foreground">
            Read of the JSON object each line is, e.g. <code className="font-mono">level</code> equals <code className="font-mono">error</code>. A line that is no JSON matches none.
          </p>
          <SwitchField label="As tall as the screen leaves it" checked={widget.fill} onChange={(fill) => set({ fill: fill || undefined })} />
          <TextField label="Empty text" value={widget.emptyText} onChange={(v) => set({ emptyText: v || undefined })} />
        </Section>
      )}

      {widget.type === "markdown" && (
        <Section title="Text">
          <AreaField label="Markdown" value={widget.content} onChange={(content) => set({ content })} rows={10} />
        </Section>
      )}

      {widget.type === "form" && (
        <Section title="Form">
          <SelectField label="Form" value={widget.form} options={forms.map((f) => ({ value: f.metadata.name, label: f.spec.title }))} onChange={(form) => set({ form })} />
        </Section>
      )}

      {widget.type === "detail" && (
        <>
          <Section title="Source">
            <SelectField
              label="Show the selected row of"
              value={widget.source}
              options={[...tables.map((id) => ({ value: `{{widgets.${id}.selectedRow}}`, label: `table “${id}”` })), ...(tables.length ? [] : [{ value: "", label: "No selectable tables on this page" }])]}
              onChange={(source) => set({ source })}
            />
            <TextField label="Empty text" value={widget.emptyText} onChange={(emptyText) => set({ emptyText })} />
            <TextField label="Rows" value={widget.rows} onChange={(v) => set({ rows: v || undefined })} mono hint="A list in the object, e.g. spec.managed.roles: one row per item, the fields as columns; a map, e.g. metadata.labels: one per key, its key and value" />
            {widget.rows && <TextField label="At row" value={widget.current} onChange={(v) => set({ current: v || undefined })} mono hint="For rows done in order: the path of the index of the one it is at. Each reads $progress: Done, Current or Next" />}
            {widget.rows && <WhereEditor label="Only the rows" where={widget.where} onChange={(where) => set({ where: where.length ? where : undefined })} />}
            {widget.rows && <YamlField label="Order" value={widget.order} onChange={(order) => set({ order: order as DetailWidget["order"] })} rows={3} hint="Instead of the list's own, each {path, first: [values that lead], descending}." />}
            {widget.rows && <SwitchField label="Search box" checked={widget.search} onChange={(search) => set({ search: search || undefined })} />}
            <SwitchField label={widget.rows ? "Hide the card while the list is empty" : "Hide the card while every field is empty"} checked={widget.hideWhenEmpty} onChange={(v) => set({ hideWhenEmpty: v || undefined })} />
          </Section>
          <Section title="Fields">
            <ColumnsEditor columns={widget.fields} onChange={(fields) => set({ fields })} />
          </Section>
        </>
      )}

      {widget.type === "tree" && (
        <>
          <Section title="Source">
            <SelectField
              label="Root object"
              value={widget.source}
              options={[
                ...tables.map((id) => ({ value: `{{widgets.${id}.selectedRow}}`, label: `selected row of table “${id}”` })),
                { value: "{{object}}", label: "the object (on a View tab)" },
              ]}
              onChange={(source) => set({ source })}
            />
            <SwitchField label="Its topology: what manages it and what it manages (Views' topology)" checked={widget.owners} onChange={(owners) => set({ owners: owners || undefined })} />
            {!widget.owners && (
              <>
                <TextField label="Resources (path in the root)" value={widget.resources} onChange={(resources) => set({ resources })} mono hint="e.g. status.resources (Argo CD), status.inventory.entries (Flux)" />
                <SelectField
                  label="Entries name their object by"
                  value={widget.entries ?? "reference"}
                  options={[
                    { value: "reference", label: "fields: group, version, kind, namespace, name" },
                    { value: "flux", label: "Flux inventory id: ns_name_group_Kind" },
                  ]}
                  onChange={(v) => set({ entries: v === "flux" ? "flux" : undefined })}
                />
                <SwitchField label="Show each resource's live status" checked={widget.liveStatus} onChange={(liveStatus) => set({ liveStatus: liveStatus || undefined })} />
              </>
            )}
            <SwitchField label="Stretch to the bottom of the screen" checked={widget.fill} onChange={(fill) => set({ fill: fill || undefined })} />
            {!widget.owners && <TextField label="Cluster (path in the root)" value={widget.cluster} onChange={(v) => set({ cluster: v || undefined })} mono hint="e.g. spec.destination.name. Empty: the root's own cluster." />}
            <ListField
              label="Children listed (group/version/resource)"
              value={widget.children?.map((c) => `${c.group || "core"}/${c.version}/${c.resource}`)}
              onChange={(v) => {
                const children = v
                  .map((s) => s.split("/"))
                  .filter((p) => p.length === 3 && p.every(Boolean))
                  .map(([g, version, resource]) => ({ group: g === "core" ? "" : g, version, resource }))
                set({ children: children.length ? children : undefined })
              }}
              mono
              hint="Comma-separated; found through ownerReferences. Empty: ReplicaSets, Pods, Jobs, EndpointSlices."
            />
            <ListField label="Hidden kinds" value={widget.hideKinds} onChange={(k) => set({ hideKinds: k.length ? k : undefined })} mono hint="Comma-separated, e.g. EndpointSlice, ReplicaSet" />
            <TextField label="Empty text" value={widget.emptyText} onChange={(emptyText) => set({ emptyText: emptyText || undefined })} />
          </Section>
          <Section title="Root state">
            <ColumnsEditor columns={widget.rootBadges ?? []} onChange={(rootBadges) => set({ rootBadges })} />
          </Section>
          {!widget.owners && (
            <Section title="Resource state (read from each entry)">
              <ColumnsEditor columns={widget.badges ?? []} onChange={(badges) => set({ badges })} />
            </Section>
          )}
        </>
      )}
    </div>
  )
}
