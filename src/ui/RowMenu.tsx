import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import "./Menu.css";
import "./AccountRows.css";

export interface RowAction {
  label: string;
  danger?: boolean;
  run(): unknown;
}

/** The ⋯ at the end of a row. */
export function RowMenu(props: { name: string; actions: RowAction[]; disabled?: boolean }) {
  let root!: HTMLSpanElement;
  let trigger!: HTMLButtonElement;
  const [open, setOpen] = createSignal(false);
  const outside = (event: PointerEvent) => !root.contains(event.target as Node) && setOpen(false);
  onMount(() => addEventListener("pointerdown", outside, true));
  onCleanup(() => removeEventListener("pointerdown", outside, true));

  const items = () => [...root.querySelectorAll<HTMLElement>("[role=menuitem]")];
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (event.key === "Escape" && open()) {
      event.stopPropagation();
      setOpen(false);
      trigger.focus();
    } else if (step && open()) {
      event.preventDefault();
      const all = items();
      all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length]?.focus();
    }
  };

  return (
    <span class="account-more" ref={root} onKeyDown={onKeyDown}>
      <button
        type="button"
        class="account-button quiet icon"
        aria-label={`More for ${props.name}`}
        aria-haspopup="menu"
        aria-expanded={open()}
        disabled={props.disabled}
        ref={trigger}
        onClick={() => {
          setOpen(!open());
          if (open()) queueMicrotask(() => items()[0]?.focus());
        }}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
        </svg>
      </button>
      <Show when={open()}>
        <div class="menu account-menu" role="menu" aria-label={props.name}>
          <For each={props.actions}>
            {(action) => (
              <button
                type="button"
                class="menu-item"
                classList={{ "account-out": action.danger }}
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  trigger.focus();
                  void action.run();
                }}
              >
                {action.label}
              </button>
            )}
          </For>
        </div>
      </Show>
    </span>
  );
}
