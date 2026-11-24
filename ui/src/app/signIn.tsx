import { createContext, useContext, useMemo, type ReactNode } from "react"
import { api } from "@/api/client"

type SignIn = (cluster: string) => Promise<void>

const SignInContext = createContext<SignIn | undefined>(undefined)

/**
 * Lets a `LoginRequired` error offer to sign in to its cluster again: the
 * backend renews the login (in kubeconfig mode, `gcloud auth login` and the
 * like, or OpenShift's web login, through the browser), then `onSignedIn`
 * fetches what failed again.
 */
export function SignInProvider({ onSignedIn, children }: { onSignedIn: () => unknown; children: ReactNode }) {
  const signIn = useMemo<SignIn>(
    () => async (cluster) => {
      await api.login(cluster)
      await onSignedIn()
    },
    [onSignedIn],
  )
  return <SignInContext.Provider value={signIn}>{children}</SignInContext.Provider>
}

/** Signs in to a cluster again, when something above offers it. */
export function useSignIn(): SignIn | undefined {
  return useContext(SignInContext)
}
