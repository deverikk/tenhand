const PANES = ".sidebar, .split-side, .pane-body:not(:has(.split-side))";
const STOPS =
  "textarea, input, button, select, a[href], [tabindex]:not([tabindex='-1']), .xterm-helper-textarea, [contenteditable]";

const lastIn = new WeakMap<Element, HTMLElement>();
addEventListener("focusin", (e) => {
  const pane = (e.target as Element).closest(PANES);
  if (pane) lastIn.set(pane, e.target as HTMLElement);
});

const canFocus = (el: HTMLElement) => el.checkVisibility() && !el.matches(":disabled, [inert] *");

/** Moves the keyboard to the pane beside the one that has it, where it last was. */
export function focusNextPane(by: 1 | -1) {
  const panes = [...document.querySelectorAll<HTMLElement>(PANES)].filter((pane) => pane.checkVisibility());
  const from = panes.findIndex((pane) => pane.contains(document.activeElement));
  for (let step = 1; step <= panes.length; step++) {
    const start = from < 0 && by < 0 ? 0 : from;
    const pane = panes[(start + by * step + panes.length * 2) % panes.length];
    const last = lastIn.get(pane);
    const stops = [...pane.querySelectorAll<HTMLElement>(STOPS)].filter(canFocus);
    const stop =
      last?.isConnected && canFocus(last)
        ? last
        : (stops.find((el) => el.matches("textarea:not([readonly])")) ?? stops[0]);
    if (!stop) continue;
    stop.focus();
    return;
  }
}
