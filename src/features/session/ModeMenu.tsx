import { createSignal, For, Match, onCleanup, Show, Switch } from "solid-js";
import { MODE_OPTIONS, modeLabel } from "./modes";
import type { PermissionMode, SessionMode } from "./protocol";
import "../../ui/Menu.css";
import "./ModeMenu.css";

function ModeIcon(props: { mode: PermissionMode }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <Switch fallback={<path d="M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4z" />}>
        <Match when={props.mode === "acceptEdits"}>
          <path d="M10.5 3 13 5.5 6 12.5H3.5V10z" />
        </Match>
        <Match when={props.mode === "auto"}>
          <path d="M9 2 4 9h4l-1 5 5-7H8z" />
        </Match>
        <Match when={props.mode === "plan"}>
          <path d="M6.5 4.5h6M6.5 8h6M6.5 11.5h6M3.5 4.5h.01M3.5 8h.01M3.5 11.5h.01" />
        </Match>
      </Switch>
    </svg>
  );
}

export function ModeMenu(props: { mode: PermissionMode; onSelect(mode: SessionMode): void }) {
  let root!: HTMLDivElement;
  let trigger!: HTMLButtonElement;
  let menu: HTMLDivElement | undefined;
  const [open, setOpen] = createSignal(false);

  const items = () => [...(menu?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])];

  const onOutside = (e: PointerEvent) => {
    if (!root.contains(e.target as Node)) close();
  };

  const show = () => {
    setOpen(true);
    addEventListener("pointerdown", onOutside, true);
    queueMicrotask(() => (menu?.querySelector<HTMLElement>("[aria-checked=true]") ?? items()[0])?.focus());
  };

  function close(refocus = false) {
    setOpen(false);
    removeEventListener("pointerdown", onOutside, true);
    if (refocus) trigger.focus();
  }
  onCleanup(() => removeEventListener("pointerdown", onOutside, true));

  const focusItem = (index: number) => {
    const list = items();
    list[(index + list.length) % list.length]?.focus();
  };

  const onMenuKeyDown = (e: KeyboardEvent) => {
    const index = items().indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") focusItem(index + 1);
    else if (e.key === "ArrowUp") focusItem(index - 1);
    else if (e.key === "Home") focusItem(0);
    else if (e.key === "End") focusItem(-1);
    else if (e.key === "Escape") close(true);
    else if (e.key === "Tab") return close();
    else return;
    e.preventDefault();
  };

  const pick = (mode: SessionMode) => {
    close(true);
    if (mode !== props.mode) props.onSelect(mode);
  };

  return (
    <div class="mode-menu" ref={root}>
      <button
        type="button"
        class="menu-trigger"
        classList={{ changed: props.mode !== "default" }}
        ref={trigger}
        aria-haspopup="menu"
        aria-expanded={open()}
        aria-label={`Permission mode: ${modeLabel(props.mode)}`}
        onClick={() => (open() ? close() : show())}
      >
        <ModeIcon mode={props.mode} />
        <span>{modeLabel(props.mode)}</span>
        <svg class="menu-chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
        </svg>
      </button>
      <Show when={open()}>
        <div class="menu" role="menu" aria-label="Permission mode" ref={menu} onKeyDown={onMenuKeyDown}>
          <For each={MODE_OPTIONS}>
            {(option) => (
              <button
                type="button"
                role="menuitemradio"
                class="menu-item mode-item"
                aria-checked={option.mode === props.mode}
                onClick={() => pick(option.mode)}
              >
                <ModeIcon mode={option.mode} />
                <span class="mode-text">
                  <span>{option.label}</span>
                  <span class="mode-detail">{option.detail}</span>
                </span>
                <Show when={option.mode === props.mode}>
                  <svg class="mode-check" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M3.5 8.5l3 3 6-7" />
                  </svg>
                </Show>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
