import { For, onCleanup, Show } from "solid-js";
import { Dynamic } from "solid-js/web";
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
    activityBar.all().filter((item) => (item.placement ?? "top") === placement);

  const onShortcut = (e: KeyboardEvent) => {
    const item = activityBar.all().find((i) => i.keybinding && matches(i.keybinding, e));
    if (!item) return;
    e.preventDefault();
    item.run();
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
  const badge = () => props.item.badge?.() ?? null;
  const title = () => (props.item.keybinding ? `${props.item.title} (${props.item.keybinding})` : props.item.title);

  return (
    <button
      type="button"
      class="activity-bar-item"
      classList={{ on: props.item.active?.() ?? false }}
      aria-label={badge() ? `${props.item.title}, ${badge()}` : props.item.title}
      aria-pressed={props.item.active ? props.item.active() : undefined}
      title={title()}
      onClick={() => props.item.run()}
    >
      <Dynamic component={props.item.icon} />
      <Show when={badge()}>
        <span class="activity-bar-badge" aria-hidden="true" />
      </Show>
    </button>
  );
}
