import { createContext, useContext } from "react"
import type { User } from "@/api/types"

export interface Session {
  /** Available personas, when the backend runs in demo mode. */
  personas?: User[]
  switchUser?: (username: string) => void
}

export const SessionContext = createContext<Session>({})

export function useSession() {
  return useContext(SessionContext)
}
