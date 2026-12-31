import { FilePlus2, Plus } from "lucide-react"
import { useState, type ReactNode } from "react"
import { Link } from "react-router"
import { useAccess } from "@/api/hooks"
import { IDP_GROUP } from "@/api/idp"
import { useFleetDiscovery, useFormForType } from "@/api/idpHooks"
import type { TypeRef } from "@/api/types"
import { PermissionGate } from "@/components/molecules/PermissionGate"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { typesOf } from "@/lib/anyType"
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

const YAML_LABEL = "Create from YAML"

export interface CreateResource {
  /** What goes where the list's actions are: "New <form>", else the YAML editor's button. */
  button: ReactNode
  /** The YAML editor as an item of the screen's "…", where a Form has the button (`bar` and `yaml` only). */
  menuItem?: ReactNode
  /** Rendered once, anywhere: what the button and the item open. */
  dialogs: ReactNode
}

/**
 * "New" for a list of any type: its Form in a dialog when one targets the
 * type, else (or additionally, with `yaml`) a YAML editor. Disabled, with the
 * reason, when the user's AccessPolicies allow no create for the type. A
 * Page, a View or a Form instead opens the Studio's builder on a new one.
 *
 * In the top bar (`bar`) the YAML editor is a + alone, named by its tooltip;
 * beside a Form's "New", it is the screen's "…" item instead, so the bar has
 * one way to create.
 */
export function useCreateResource({ list, namespace: listed, yaml = false, bar = false }: { list: TypeRef; namespace?: string; yaml?: boolean; bar?: boolean }): CreateResource {
  // An object is made in one namespace: a list of several leaves it to pick.
  const namespace = singleNamespace(listed)
  const access = useAccess()
  const [formOpen, setFormOpen] = useState(false)
  const [yamlOpen, setYamlOpen] = useState(false)
  const fanOut = list.cluster.includes("*")
  const discovery = useFleetDiscovery(list.cluster, list.group)
  // Of a list of every type of a group, the first says what they share; the form or the YAML says which is made.
  const type = typesOf(list, discovery.data)[0]
  const form = useFormForType(list.group, list.resource)
  const allowed = fanOut
    ? canSomewhere(access, "create", list)
    : type
      ? can(access, "create", { cluster: list.cluster, group: list.group, resource: list.resource, namespace: namespace || undefined, namespaced: type.namespaced })
      : false

  // A Page, a View or a Form is made where it is edited: in the Studio's builder, whatever the list.
  const builder = list.group === IDP_GROUP ? STUDIO_BUILDERS[list.resource] : undefined
  if (builder) {
    const go = allowed && !!access?.studio
    const label = `New ${builder.noun}`
    return {
      button: (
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
      ),
      dialogs: null,
    }
  }

  // Start the form where the list is: the fields that place the object (not, say, an Argo CD destination).
  const clusterField = form && form.spec.fields.find((f) => f.name === valueRef(form.spec.cluster))
  const nsField = form && type && form.spec.fields.find((f) => f.name === valueRef(form.spec.resources.find((r) => r.kind === type.kind)?.metadata?.namespace))
  const initialValues = {
    ...(clusterField && !fanOut ? { [clusterField.name]: list.cluster } : {}),
    ...(nsField && namespace && !fanOut ? { [nsField.name]: namespace } : {}),
  }

  const withYaml = !!type && (!form || yaml)
  const yamlInMenu = withYaml && !!form && bar
  const yamlButton =
    withYaml && !yamlInMenu ? (
      <PermissionGate allowed={allowed}>
        {bar && !form ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="icon-sm" variant="outline" disabled={!allowed} onClick={() => setYamlOpen(true)} aria-label={YAML_LABEL}>
                <Plus />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{YAML_LABEL}</TooltipContent>
          </Tooltip>
        ) : (
          <Button size="sm" variant="outline" disabled={!allowed} onClick={() => setYamlOpen(true)} title={YAML_LABEL}>
            <FilePlus2 /> {YAML_LABEL}
          </Button>
        )}
      </PermissionGate>
    ) : null

  return {
    button: (
      <>
        {form && (
          <PermissionGate allowed={allowed}>
            {/* The title names it where the top bar shows only its icon. */}
            <Button size="sm" disabled={!allowed} onClick={() => setFormOpen(true)} title={`New ${form.spec.title}`}>
              <Plus /> New {form.spec.title}
            </Button>
          </PermissionGate>
        )}
        {yamlButton}
      </>
    ),
    menuItem: yamlInMenu ? (
      <DropdownMenuItem disabled={!allowed} onSelect={() => setYamlOpen(true)}>
        <FilePlus2 /> {YAML_LABEL}
      </DropdownMenuItem>
    ) : undefined,
    dialogs: (
      <>
        {form && <FormDialog form={form} initialValues={initialValues} open={formOpen} onOpenChange={setFormOpen} />}
        {type && withYaml && <CreateFromYamlDialog cluster={list.cluster} type={type} namespace={namespace} open={yamlOpen} onOpenChange={setYamlOpen} />}
      </>
    ),
  }
}

/** `useCreateResource`'s button and dialogs, where there is no "…" (a card's header). */
export function CreateResourceButton(props: { list: TypeRef; namespace?: string; yaml?: boolean }) {
  const { button, dialogs } = useCreateResource(props)
  return (
    <>
      {button}
      {dialogs}
    </>
  )
}
