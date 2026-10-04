import { useParams, useSearchParams } from "react-router"
import { useResourceForm } from "@/api/idpHooks"
import { ErrorState } from "@/components/molecules/ErrorState"
import { PageHeader } from "@/components/molecules/PageHeader"
import { ResourceFormRunner } from "@/components/organisms/ResourceFormRunner"
import { Skeleton } from "@/components/ui/skeleton"
import { paths } from "@/lib/routing"

/** Runs a ResourceForm full-page. */
export function CreatePage() {
  const { form: name } = useParams()
  const [search] = useSearchParams()
  const form = useResourceForm(name)
  if (form.isPending) return <Skeleton className="h-96" />
  if (form.isError) return <ErrorState error={form.error} />
  return (
    <div className="flex flex-col gap-6">
      <PageHeader crumbs={[{ label: "Self-service", to: paths.page("self-service") }, { label: form.data.spec.title }]} title={`New ${form.data.spec.title.toLowerCase()}`} description={form.data.spec.description} icon={form.data.spec.icon} escapeToParent={false} />
      <ResourceFormRunner key={name} form={form.data} initialValues={Object.fromEntries(search)} />
    </div>
  )
}
