import { useEffect, useState } from "react"
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router"
import { useAccess, useResource } from "@/api/hooks"
import { IDP_TYPES, useForm, usePage } from "@/api/idpHooks"
import type { View } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { useProfileState } from "@/app/profile"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ErrorState } from "@/components/molecules/ErrorState"
import { blankForm, FormBuilder } from "@/components/organisms/studio/FormBuilder"
import { blankPage, PageBuilder } from "@/components/organisms/studio/PageBuilder"
import { blankView, ViewBuilder } from "@/components/organisms/studio/ViewBuilder"
import { Skeleton } from "@/components/ui/skeleton"
import { paths, type NewPageState } from "@/lib/routing"
import { movePage } from "@/lib/sidebarLayout"

const loading = <Skeleton className="m-6 h-[calc(var(--screen-vh)*0.8)]" />
const disabled = <EmptyState className="mt-20" icon="palette" title="The Studio isn't enabled for you" description="Ask a platform admin for an AccessPolicy with ui.studio: true." />

/** Edit a Page CR visually. Requires an AccessPolicy with `ui.studio: true`. */
export function StudioPage() {
  const { page: name } = useParams()
  const access = useAccess()
  const page = usePage(name)
  if (page.isPending || !access) return loading
  if (page.isError) return <ErrorState error={page.error} className="mt-20" />
  if (!access.studio) return disabled
  return <PageBuilder key={page.data.metadata.uid} page={page.data} />
}

/**
 * A new Page, built in the same builder as one that exists and created by its
 * Save, then edited on as that one (its own URL). Asked for from the
 * sidebar, it is added there too, where it was asked for.
 */
export function StudioNewPage() {
  const [params] = useSearchParams()
  const { addTo } = (useLocation().state ?? {}) as NewPageState
  const navigate = useNavigate()
  const access = useAccess()
  const { active, layout, arrange, locked } = useProfileState()
  const [blank] = useState(() => blankPage(params.get("title") || undefined))
  const [created, setCreated] = useState<string>()
  // After the render that knows nothing is unsaved, so leaving doesn't ask.
  useEffect(() => {
    if (created) navigate(paths.studio(created), { replace: true })
  }, [created, navigate])
  if (!access) return loading
  if (!access.studio) return disabled
  return (
    <PageBuilder
      page={blank}
      onCreated={(page) => {
        if (addTo && active && !locked) arrange(movePage(active, layout, page.metadata.name, undefined, addTo))
        setCreated(page.metadata.name)
      }}
    />
  )
}

/** A new View, built as one that exists is (of `?group=&resource=` when given), then edited on at its own URL. */
export function StudioNewView() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const access = useAccess()
  const [blank] = useState(() => blankView({ group: params.get("group") ?? "", resource: params.get("resource") ?? "" }))
  const [created, setCreated] = useState<string>()
  useEffect(() => {
    if (created) navigate(paths.studioView(created), { replace: true })
  }, [created, navigate])
  if (!access) return loading
  if (!access.studio) return disabled
  return <ViewBuilder view={blank} onCreated={(view) => setCreated(view.metadata.name)} />
}

/** Edit a Form CR visually: its fields, what it creates, and the form as it opens. */
export function StudioFormPage() {
  const { form: name } = useParams()
  const access = useAccess()
  const form = useForm(name)
  if (form.isPending || !access) return loading
  if (form.isError) return <ErrorState error={form.error} className="mt-20" />
  if (!access.studio) return disabled
  return <FormBuilder key={form.data.metadata.uid} form={form.data} />
}

/** A new Form, built as one that exists is, then edited on at its own URL. */
export function StudioNewForm() {
  const navigate = useNavigate()
  const access = useAccess()
  const [blank] = useState(() => blankForm())
  const [created, setCreated] = useState<string>()
  useEffect(() => {
    if (created) navigate(paths.studioForm(created), { replace: true })
  }, [created, navigate])
  if (!access) return loading
  if (!access.studio) return disabled
  return <FormBuilder form={blank} onCreated={(form) => setCreated(form.metadata.name)} />
}

/** Edit a View CR visually, as a Page is. */
export function StudioViewPage() {
  const { view: name } = useParams()
  const access = useAccess()
  const view = useResource(name ? { ...IDP_TYPES.views, name } : null)
  if (view.isPending || !access) return loading
  if (view.isError) return <ErrorState error={view.error} className="mt-20" />
  if (!access.studio) return disabled
  return <ViewBuilder key={view.data.metadata.uid} view={view.data as ClusterObject<View>} />
}
