const STOPS =
  "input:is([type=text], [type=checkbox], :checked), textarea, select, [tabindex='0'], button:not(:disabled)";

/** Keeps Tab inside a dialog and lets Escape close it. */
export function trapFocus(e: KeyboardEvent, dialog: HTMLElement, close: () => void) {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    close();
  } else if (e.key === "Tab") {
    const stops = [...dialog.querySelectorAll<HTMLElement>(STOPS)];
    const index = stops.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
  }
}
