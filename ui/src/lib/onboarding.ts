// Whether the user put off onboarding in this browser tab: the welcome
// screen comes back in the next one, until the hub has a `Cluster`.

const KEY = "kubernetic-portal:onboarding-skipped"

export function onboardingSkipped(): boolean {
  try {
    return sessionStorage.getItem(KEY) === "1"
  } catch {
    return false
  }
}

export function skipOnboarding() {
  try {
    sessionStorage.setItem(KEY, "1")
  } catch {
    // Without storage, the skip lasts until the next navigation to the app's root.
  }
}
