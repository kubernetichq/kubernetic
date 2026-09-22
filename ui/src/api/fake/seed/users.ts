import type { User } from "../../types"

/** Personas to view the IDP as. Their groups decide which AccessPolicies apply. */
export const PERSONAS: User[] = [
  { username: "alex", displayName: "Alex Rivera", email: "alex@acme.io", groups: ["platform-admins", "developers"] },
  { username: "sam", displayName: "Sam Chen", email: "sam@acme.io", groups: ["team-payments", "developers"] },
  { username: "jordan", displayName: "Jordan Okafor", email: "jordan@acme.io", groups: ["sre-oncall", "developers"] },
  // No Profile is for QA, so Morgan falls back to the default one.
  { username: "morgan", displayName: "Morgan Lee", email: "morgan@acme.io", groups: ["qa"] },
]
