import { FolderTree, Server } from "lucide-react"
import { useCallback, useMemo, useState } from "react"
import { useResourceList } from "@/api/hooks"
import { useClusters } from "@/api/idpHooks"
import { useScopeControls } from "@/app/scope"
import { ClusterBadge } from "@/components/atoms/ClusterBadge"
import { PickerMenu, type PickerOption } from "@/components/molecules/PickerMenu"
import { isNamespaceName, joinNamespaces, splitNamespaces } from "@/lib/names"
import { useKeyShortcut } from "@/lib/useKeyShortcut"

const CLUSTER_KEY = "c"
const NAMESPACE_KEY = "n"

/**
 * The top bar's cluster and namespace: what every screen is looked at through.
 * C and N open them. A picker the screen on show doesn't use only says what
 * is picked: grayed out, and neither a click nor its key opens it.
 */
export function ScopePicker() {
  const { shown, screen, pick } = useScopeControls()
  const [open, setOpen] = useState<"cluster" | "namespace" | null>(null)
  // An object's screen locks them: they say where it is, and the keys do nothing.
  const locked = !!screen?.locked
  // Nor does one the screen doesn't use open: a pick there would change nothing on show.
  const inert = { cluster: locked || !screen?.uses.cluster, namespace: locked || !screen?.uses.namespace }
  useKeyShortcut(CLUSTER_KEY, () => setOpen("cluster"), !inert.cluster)
  useKeyShortcut(NAMESPACE_KEY, () => setOpen("namespace"), !inert.namespace)

  const { clusters, isPending: clustersLoading } = useClusters()
  const namespaces = useResourceList(open === "namespace" ? { cluster: shown.cluster, group: "", version: "v1", resource: "namespaces" } : null)

  const clusterOptions = useMemo<PickerOption[]>(
    () => [
      ...(screen?.singleCluster ? [] : [{ value: "*", label: "All clusters", keywords: ["all"] }]),
      ...clusters.map((c) => ({ value: c.metadata.name, label: <ClusterBadge name={c.metadata.name} environment={c.spec.environment} />, keywords: [c.spec.environment, c.spec.displayName] })),
    ],
    [clusters, screen?.singleCluster],
  )
  // One namespace or several (`a|b`), which every list fans out over.
  const picked = useMemo(() => splitNamespaces(shown.namespace), [shown.namespace])
  const namespaceOptions = useMemo<PickerOption[]>(() => {
    const names = new Set((namespaces.data?.items ?? []).map((n) => n.metadata.name))
    // The picked ones stay listed even where they don't exist, so they can be seen and changed.
    for (const n of picked) names.add(n)
    return [{ value: "", label: "All namespaces", keywords: ["all"], single: true }, ...[...names].sort().map((n) => ({ value: n, label: <span className="font-mono text-xs">{n}</span> }))]
  }, [namespaces.data, picked])
  const toggleNamespace = (n: string) => pick({ namespace: joinNamespaces(picked.includes(n) ? picked.filter((p) => p !== n) : [...picked, n]) })

  // Whoever may not list namespaces may still work in one: they type its name.
  const forbidden = (namespaces.error as { status?: number } | null)?.status === 403
  const customNamespace = useCallback(
    (typed: string): PickerOption | null =>
      isNamespaceName(typed)
        ? {
            value: typed,
            label: (
              <span>
                Use <span className="font-mono text-xs">{typed}</span>
              </span>
            ),
          }
        : null,
    [],
  )

  const environment = clusters.find((c) => c.metadata.name === shown.cluster)?.spec.environment
  const unused = (what: string) => `${what} · not used on this screen`
  const tip = (what: string, used: boolean | undefined) => (!used ? unused(what) : locked ? `${what} · where this object is` : what)
  return (
    <div className="flex min-w-0 items-center" role="group" aria-label="Scope">
      <PickerMenu
        label="Cluster"
        icon={<Server className="size-3.5" />}
        value={shown.cluster}
        display={shown.cluster === "*" ? "All clusters" : <ClusterBadge name={shown.cluster} environment={environment} />}
        options={clusterOptions}
        onChange={(cluster) => pick({ cluster })}
        open={open === "cluster"}
        onOpenChange={(o) => setOpen(o ? "cluster" : null)}
        tooltip={tip("Cluster", screen?.uses.cluster)}
        readOnly={inert.cluster}
        shortcut={CLUSTER_KEY.toUpperCase()}
        loading={clustersLoading}
        className="min-w-0 shrink"
      />
      <PickerMenu
        label="Namespace"
        icon={<FolderTree className="size-3.5" />}
        value={shown.namespace}
        display={picked.length > 1 ? `${picked[0]} +${picked.length - 1}` : picked[0] || "All namespaces"}
        options={namespaceOptions}
        onChange={(namespace) => pick({ namespace })}
        selected={picked}
        onToggle={locked ? undefined : toggleNamespace}
        open={open === "namespace"}
        onOpenChange={(o) => setOpen(o ? "namespace" : null)}
        tooltip={tip(picked.length > 1 ? `Namespaces: ${picked.join(", ")}` : "Namespace", screen?.uses.namespace)}
        readOnly={inert.namespace}
        shortcut={NAMESPACE_KEY.toUpperCase()}
        loading={namespaces.isPending}
        custom={customNamespace}
        placeholder={forbidden ? "Type a namespace…" : undefined}
        note={forbidden ? "You may not list namespaces here: type the name of one." : undefined}
        className="min-w-0 shrink"
      />
    </div>
  )
}
