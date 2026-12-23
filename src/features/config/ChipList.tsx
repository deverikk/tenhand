import { createSignal, For, Show } from "solid-js";
import { CrossIcon } from "./icons";

/** Names you can take away or add to. */
export function ChipList(props: {
  label: string;
  items: string[];
  shown?(item: string): string;
  readOnly: boolean;
  /** What one is, for the field that adds it. */
  adds: string;
  placeholder: string;
  onAdd(item: string): void;
  onRemove(item: string): void;
}) {
  const [adding, setAdding] = createSignal(false);
  const shown = (item: string) => props.shown?.(item) ?? item;
  const add = (typed: string) => {
    if (typed.trim()) props.onAdd(typed.trim());
    setAdding(false);
  };

  return (
    <div class="config-field" role="group" aria-label={props.label}>
      <span class="config-label">{props.label}</span>
      <div class="config-tools">
        <For each={props.items}>
          {(item) => (
            <span class="config-tool">
              {shown(item)}
              <Show when={!props.readOnly}>
                <button type="button" aria-label={`Take out ${shown(item)}`} onClick={() => props.onRemove(item)}>
                  <CrossIcon />
                </button>
              </Show>
            </span>
          )}
        </For>
        <Show when={!props.readOnly} fallback={<Show when={!props.items.length}>Nothing extra</Show>}>
          <Show
            when={adding()}
            fallback={
              <button type="button" class="strip-button quiet" onClick={() => setAdding(true)}>
                Add
              </button>
            }
          >
            <input
              class="config-input small"
              aria-label={props.adds}
              placeholder={props.placeholder}
              ref={(input) => queueMicrotask(() => input.focus())}
              onBlur={(e) => adding() && add(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") add(e.currentTarget.value);
                else if (e.key === "Escape") setAdding(false);
              }}
            />
          </Show>
        </Show>
      </div>
    </div>
  );
}
