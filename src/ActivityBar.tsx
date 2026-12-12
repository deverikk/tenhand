import { createSignal, For, onCleanup, Show } from "solid-js";
import { Dynamic, Portal } from "solid-js/web";
import { activityBar, type ActivityBarItem } from "./core";
import "./ActivityBar.css";

const matches = (binding: string, e: KeyboardEvent) => {
  const parts = binding.split("+");
  const key = parts.pop()!;
  return (
    e.ctrlKey === parts.includes("Ctrl") &&
    e.shiftKey === parts.includes("Shift") &&
    e.altKey === parts.includes("Alt") &&
    !e.metaKey &&
    e.key.toUpperCase() === key.toUpperCase()
  );
};

export function ActivityBar(props: { edge: boolean }) {
  const at = (placement: ActivityBarItem["placement"]) =>
    activityBar
      .all()
      .filter((item) => (item.placement ?? "top") === placement && (item.visible?.() ?? true))
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const onShortcut = (e: KeyboardEvent) => {
    const item = activityBar.all().find((i) => i.run && i.keybinding && matches(i.keybinding, e));
    if (!item) return;
    e.preventDefault();
    item.run!();
  };
  addEventListener("keydown", onShortcut);
  onCleanup(() => removeEventListener("keydown", onShortcut));

  return (
    <nav class="activity-bar" classList={{ edge: props.edge }} aria-label="Destinations">
      <For each={at("top")}>{(item) => <ActivityButton item={item} />}</For>
      <div class="activity-bar-gap" />
      <For each={at("bottom")}>{(item) => <ActivityButton item={item} />}</For>
    </nav>
  );
}

function ActivityButton(props: { item: ActivityBarItem }) {
  const [open, setOpen] = createSignal(false);
  let button!: HTMLButtonElement;
  const badge = () => props.item.badge?.() ?? null;
  const title = () => {
    const name = props.item.keybinding ? `${props.item.title} (${props.item.keybinding})` : props.item.title;
    const hint = props.item.hint?.();
    return hint ? `${name} · ${hint}` : name;
  };
  const pressed = () => (props.item.popup ? undefined : props.item.active?.());

  return (
    <>
      <button
        type="button"
        class="activity-bar-item"
        classList={{ on: open() || (props.item.active?.() ?? false) }}
        aria-label={badge() ? `${props.item.title}, ${badge()}` : props.item.title}
        aria-pressed={pressed()}
        aria-haspopup={props.item.popup ? "dialog" : undefined}
        aria-expanded={props.item.popup ? open() : undefined}
        title={title()}
        ref={button}
        onClick={() => (props.item.popup ? setOpen(!open()) : props.item.run?.())}
      >
        <Dynamic component={props.item.icon} />
        <Show when={badge()}>
          <span class="activity-bar-badge" aria-hidden="true" />
        </Show>
      </button>
      <Show when={open() && props.item.popup}>
        {(popup) => (
          <Portal>
            <Dynamic
              component={popup()}
              anchor={button}
              onClose={(refocus: boolean) => {
                setOpen(false);
                if (refocus) button.focus();
              }}
            />
          </Portal>
        )}
      </Show>
    </>
  );
}
