export interface DemoOptions {
  /** Where the demo opens, as a path in the portal: `/` (the home Page) unless given. */
  path?: string
  /** The persona it opens as: alex (platform admin, the default), sam, jordan or morgan. */
  user?: string
  /** Dark (the default) or light. */
  theme?: "dark" | "light"
}

/**
 * Renders the demo into `box`, which the page sizes (it needs a height): the
 * app's screen is the box. Everything the app would put on the page (dialogs,
 * menus, the sidebar) stays inside it, and its keyboard shortcuts work while
 * the focus is in it. Returns what unmounts it. One demo per page.
 */
export function mount(box: HTMLElement, options?: DemoOptions): () => void
