import { PackageX } from "lucide-react"
import type { TypeRequirement } from "@/api/idp"
import { useServedTypes } from "@/api/idpHooks"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { typeName, unmetRequirements } from "@/lib/requires"

/** Why a Page or a Form (`what`) isn't offered: reached by URL, it's about a tool no cluster runs. Nothing where one does. */
export function MissingTypes({ what, requires, hiddenFrom }: { what: "page" | "form"; requires: TypeRequirement[] | undefined; hiddenFrom: string }) {
  const served = useServedTypes()
  const missing = unmetRequirements(requires, served)
  if (!served.settled || !missing.length) return null
  return (
    <Alert>
      <PackageX />
      <AlertTitle>Not installed on any cluster</AlertTitle>
      <AlertDescription>
        <p>
          This {what} needs {missing.map((t, i) => <span key={typeName(t)}>{i > 0 && ", "}<code className="font-mono">{typeName(t)}</code></span>)}, which no cluster serves, so it is hidden from {hiddenFrom}.
        </p>
      </AlertDescription>
    </Alert>
  )
}
