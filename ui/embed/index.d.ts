export interface DemoOptions {
  /** Where the demo opens, as a path in the portal: `/` (the home Page) unless given. */
  path?: string
  /** The persona it opens as: alex (platform admin, the default), sam, jordan or morgan. */
  user?: string
  /** Dark (the default) or light. */
  theme?: "dark" | "light"
  /** How big the app is drawn, as a browser's zoom: 1 (the default), or 0.8 to fit more of it in the box. */
  zoom?: number
}

export interface NavigateOptions {
  /** The persona to see it as (alex, sam, jordan or morgan): the current one unless given. */
  user?: string
  /**
   * A shortcut to press once the screen is up, to show what it does: a key it
   * binds (`t` opens a terminal on a workload), pressed as soon as the screen
   * binds it, or `mod+k`, the command palette.
   */
  press?: string
}

/** The mounted demo, for the page to drive it (its own tabs for features, say). */
export interface Demo {
  /** Opens a path in the demo (`/p/argocd`, `/create/web-service`), at its top, closing any menu or terminal open. */
  navigate(path: string, options?: NavigateOptions): void
  /** Removes the demo, leaving the box as it was. */
  unmount(): void
}

/**
 * Renders the demo into `box`, which the page sizes (it needs a height): the
 * app's screen is the box. Everything the app would put on the page (dialogs,
 * menus, the sidebar) stays inside it, and its keyboard shortcuts work while
 * the focus is in it. It takes the scroll wheel only once clicked (the page
 * scrolls past it until then). Returns the `Demo`, to navigate it and unmount
 * it. One demo per page.
 */
export function mount(box: HTMLElement, options?: DemoOptions): Demo
