import { Plus } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"
import { useAccess } from "@/api/hooks"
import { IDP_GROUP } from "@/api/idp"
import { useFleetDiscovery, useFormForType } from "@/api/idpHooks"
import type { TypeRef } from "@/api/types"
import { PermissionGate } from "@/components/molecules/PermissionGate"
import { Button } from "@/components/ui/button"
import { can, canSomewhere } from "@/lib/access"
import { singleNamespace } from "@/lib/names"
import { paths } from "@/lib/routing"
import { CreateFromYamlDialog } from "./CreateFromYamlDialog"
import { FormDialog } from "./FormDialog"

/** `x` when the template is exactly `{{values.x}}`. */
const valueRef = (tpl: unknown) => (typeof tpl === "string" ? /^\s*\{\{\s*values\.([\w-]+)\s*\}\}\s*$/.exec(tpl)?.[1] : undefined)

/** The portal's types the Studio builds, by resource: a new one is made in the builder that edits it. */
const STUDIO_BUILDERS: Record<string, { noun: string; path: () => string }> = {
  pages: { noun: "page", path: () => paths.newPage() },
  views: { noun: "view", path: () => paths.newView() },
  forms: { noun: "form", path: () => paths.newForm() },
}

/**
 * "New" for a list of any type: its Form in a dialog when one targets
 * the type, else (or additionally, with `yaml`) a YAML editor. Disabled, with
 * the reason, when the user's AccessPolicies allow no create for the type.
 * A Page, a View or a Form instead opens the Studio's builder on a new one.
 */
export function CreateResourceButton({ list, namespace: listed, yaml = false }: { list: TypeRef; namespace?: string; yaml?: boolean }) {
  // An object is made in one namespace: a list of several leaves it to pick.
  const namespace = singleNamespace(listed)
  const access = useAccess()
  const [open, setOpen] = useState(false)
  const fanOut = list.cluster.includes("*")
  const discovery = useFleetDiscovery(list.cluster, list.group)
  const type = discovery.data?.find((t) => t.group === list.group && t.resource === list.resource)
  const form = useFormForType(list.group, list.resource)
  const allowed = fanOut
    ? canSomewhere(access, "create", list)
    : type
      ? can(access, "create", { cluster: list.cluster, group: list.group, resource: list.resource, namespace: namespace || undefined, namespaced: type.namespaced })
      : false

  // Start the form where the list is: the fields that place the object (not, say, an Argo CD destination).
  const clusterField = form && form.spec.fields.find((f) => f.name === valueRef(form.spec.cluster))
  const nsField = form && type && form.spec.fields.find((f) => f.name === valueRef(form.spec.resources.find((r) => r.kind === type.kind)?.metadata?.namespace))
  const initialValues = {
    ...(clusterField && !fanOut ? { [clusterField.name]: list.cluster } : {}),
    ...(nsField && namespace && !fanOut ? { [nsField.name]: namespace } : {}),
  }

  // A Page, a View or a Form is made where it is edited: in the Studio's builder, whatever the list.
  const builder = list.group === IDP_GROUP ? STUDIO_BUILDERS[list.resource] : undefined
  if (builder) {
    const go = allowed && !!access?.studio
    const label = `New ${builder.noun}`
    return (
      <PermissionGate allowed={go} reason={access?.studio ? undefined : "The Studio isn't enabled for you: ask a platform admin for an AccessPolicy with ui.studio: true."}>
        {go ? (
          <Button size="sm" asChild title={label}>
            <Link to={builder.path()}>
              <Plus /> {label}
            </Link>
          </Button>
        ) : (
          <Button size="sm" disabled title={label}>
            <Plus /> {label}
          </Button>
        )}
      </PermissionGate>
    )
  }

  return (
    <>
      {form && (
        <>
          <PermissionGate allowed={allowed}>
            {/* The title names it where the top bar shows only its icon. */}
            <Button size="sm" disabled={!allowed} onClick={() => setOpen(true)} title={`New ${form.spec.title}`}>
              <Plus /> New {form.spec.title}
            </Button>
          </PermissionGate>
          <FormDialog form={form} initialValues={initialValues} open={open} onOpenChange={setOpen} />
        </>
      )}
      {type && (!form || yaml) && (
        <PermissionGate allowed={allowed}>
          <CreateFromYamlDialog cluster={list.cluster} type={type} namespace={namespace} disabled={!allowed} />
        </PermissionGate>
      )}
    </>
  )
}
