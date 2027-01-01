import { useParams, useSearchParams } from "react-router"
import { useForm } from "@/api/idpHooks"
import { ErrorState } from "@/components/molecules/ErrorState"
import { MissingTypes } from "@/components/molecules/MissingTypes"
import { PageHeader } from "@/components/molecules/PageHeader"
import { FormRunner } from "@/components/organisms/FormRunner"
import { Skeleton } from "@/components/ui/skeleton"
import { formRequires } from "@/lib/requires"
import { paths } from "@/lib/routing"

/** Runs a Form full-page. */
export function CreatePage() {
  const { form: name } = useParams()
  const [search] = useSearchParams()
  const form = useForm(name)
  if (form.isPending) return <Skeleton className="h-96" />
  if (form.isError) return <ErrorState error={form.error} />
  return (
    <div className="flex flex-col gap-6">
      <PageHeader crumbs={[{ label: "Self-service", to: paths.page("self-service") }, { label: form.data.spec.title }]} title={`New ${form.data.spec.title}`} description={form.data.spec.description} icon={form.data.spec.icon} escapeToParent={false} />
      <MissingTypes what="form" requires={formRequires(form.data)} hiddenFrom="search and Self-service" />
      <FormRunner key={name} form={form.data} initialValues={Object.fromEntries(search)} />
    </div>
  )
}
