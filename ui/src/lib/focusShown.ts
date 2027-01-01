/**
 * Focuses `el` and has it say so. After a click the browser rings only what
 * takes typing, so a picker focused for the user looks as if it weren't:
 * until it loses the focus, `data-focus-shown` has it drawn as
 * `:focus-visible` is (`SelectField`).
 */
export function focusShown(el: HTMLElement) {
  el.focus()
  if (document.activeElement !== el) return
  el.dataset.focusShown = ""
  el.addEventListener("blur", () => delete el.dataset.focusShown, { once: true })
}
