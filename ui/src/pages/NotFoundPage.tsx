import { Link } from "react-router"
import { EmptyState } from "@/components/atoms/EmptyState"
import { Button } from "@/components/ui/button"

export function NotFoundPage() {
  return <EmptyState icon="circle-help" title="Nothing lives at this URL" action={<Button asChild size="sm" variant="outline"><Link to="/">Go home</Link></Button>} />
}
