import { createSignal, onCleanup, Show, type JSX } from "solid-js";
import "../../ui/Menu.css";
import { hasText, isPicture } from "./copies";
import { kindOf } from "./kinds";

export type CopyAction = "browser" | "save" | "picture" | "text" | "folder";

export function CopyMenu(props: { name: string; onPick(action: CopyAction): void }) {
  let trigger!: HTMLButtonElement;
  const [open, setOpen] = createSignal(false);
  const close = () => {
    setOpen(false);
    trigger.focus();
  };
  return (
    <span class="artifact-more">
      <button
        type="button"
        class="artifact-tool"
        aria-label="More"
        data-tip="More"
        aria-haspopup="menu"
        aria-expanded={open()}
        ref={trigger}
        onClick={() => setOpen(!open())}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" stroke-width="2" />
        </svg>
      </button>
      <Show when={open()}>
        <Items
          name={props.name}
          onPick={(action) => {
            close();
            props.onPick(action);
          }}
          onClose={close}
          onLeave={() => setOpen(false)}
        />
      </Show>
    </span>
  );
}

function Items(props: { name: string; onPick(action: CopyAction): void; onClose(): void; onLeave(): void }) {
  let menu!: HTMLDivElement;
  const outside = (e: PointerEvent) => {
    if (!menu.parentElement?.contains(e.target as Node)) props.onLeave();
  };
  addEventListener("pointerdown", outside, true);
  // A click inside the page never reaches this window, but it does take the focus.
  addEventListener("blur", props.onLeave);
  onCleanup(() => {
    removeEventListener("pointerdown", outside, true);
    removeEventListener("blur", props.onLeave);
  });
  queueMicrotask(() => menu.querySelector<HTMLElement>("[role=menuitem]")?.focus());

  const onKeyDown = (e: KeyboardEvent) => {
    const items = [...menu.querySelectorAll<HTMLElement>("[role=menuitem]")];
    const index = items.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: -1 }[e.key];
    if (to !== undefined) items.at(to % items.length)?.focus();
    else if (e.key === "Escape") props.onClose();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const item = (action: CopyAction, label: string, icon: JSX.Element, note?: string) => (
    <button type="button" class="menu-item" role="menuitem" onClick={() => props.onPick(action)}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        {icon}
      </svg>
      <span>{label}</span>
      <Show when={note}>
        <span class="artifact-keys">{note}</span>
      </Show>
    </button>
  );
  return (
    <div class="menu artifact-more-menu" role="menu" aria-label="More" ref={menu} onKeyDown={onKeyDown}>
      <Show when={["html", "react"].includes(kindOf(props.name).kind)}>
        {item(
          "browser",
          "Open in your browser",
          <path d="M9.5 3H13v3.5M13 3 7.5 8.5M6.5 3.5h-2A1.5 1.5 0 0 0 3 5v6.5A1.5 1.5 0 0 0 4.5 13H11a1.5 1.5 0 0 0 1.5-1.5v-2" />,
        )}
      </Show>
      {item(
        "save",
        "Save a copy…",
        <path d="M8 2.5v7m0 0L5.2 6.7M8 9.5l2.8-2.8M3 11v1.5A1.5 1.5 0 0 0 4.5 14h7a1.5 1.5 0 0 0 1.5-1.5V11" />,
        "Ctrl+S",
      )}
      <Show when={isPicture(props.name)}>
        {item(
          "picture",
          "Copy as picture",
          <path d="M3.5 3h9A1.5 1.5 0 0 1 14 4.5v7a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7A1.5 1.5 0 0 1 3.5 3zM2.5 11l3-3 2.5 2.5 2-2 3.5 3.5M10.5 5.8h.01" />,
        )}
      </Show>
      <Show when={hasText(props.name)}>
        {item(
          "text",
          "Copy",
          <path d="M6.5 5.5h5A1.5 1.5 0 0 1 13 7v5a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 5 12V7a1.5 1.5 0 0 1 1.5-1.5zM3 10.5V4a1.5 1.5 0 0 1 1.5-1.5H10" />,
        )}
      </Show>
      {item(
        "folder",
        "Show in folder",
        <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3L8 4.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />,
      )}
    </div>
  );
}
