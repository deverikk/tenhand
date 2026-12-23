import { createSignal, For, Show, type Component, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import { Spinner } from "../../ui/Spinner";
import { SessionMenu, type MenuAction } from "../session";
import { PlusIcon } from "./icons";
import { moveInList } from "./pageHelpers";

export interface ListRow {
  key: string;
  icon: Component;
  label: string;
  about: string;
  /** Greyed, because nothing uses it. */
  unused?: boolean;
  unsaved?: boolean;
  /** Said instead of what it's about, such as that it changed just now. */
  note?: string;
  /** Short text at the end, such as a size. */
  side?: string;
  mark?: "needs" | "busy" | "bad";
}

/** The left side of a section: a heading with + and the items in groups. */
export function ConfigList(props: {
  title: string;
  add: string;
  /** What + offers. Without them it does `onAdd`. */
  actions?: MenuAction[];
  onAdd?(): void;
  groups: { title: string; tip?: string; rows: ListRow[] }[];
  current?: string;
  onSelect(key: string): void;
  children?: JSX.Element;
}) {
  let addButton!: HTMLButtonElement;
  const [menuAt, setMenuAt] = createSignal<{ x: number; y: number } | null>(null);

  return (
    <section class="config-list" aria-label={props.title} onKeyDown={moveInList}>
      <div class="config-list-head">
        <h2>{props.title}</h2>
        <button
          type="button"
          class="config-icon-button"
          aria-label={props.add}
          data-tip={props.add}
          aria-haspopup={props.actions ? "menu" : "dialog"}
          ref={addButton}
          onClick={() => {
            if (!props.actions) return props.onAdd?.();
            const box = addButton.getBoundingClientRect();
            setMenuAt(menuAt() ? null : { x: box.left, y: box.bottom + 4 });
          }}
        >
          <PlusIcon />
        </button>
        <Show when={menuAt()}>
          {(at) => (
            <SessionMenu
              label={props.add}
              at={at()}
              trigger={addButton}
              actions={props.actions!}
              onClose={(refocus) => {
                setMenuAt(null);
                if (refocus) addButton.focus();
              }}
            />
          )}
        </Show>
      </div>
      <For each={props.groups}>
        {(group) => (
          <>
            <h3 data-tip={group.tip}>
              {group.title}
              <span>{group.rows.length}</span>
            </h3>
            <For each={group.rows}>
              {(row) => (
                <button
                  type="button"
                  class="config-item"
                  classList={{ unused: row.unused }}
                  aria-current={props.current === row.key ? "true" : undefined}
                  onClick={() => props.onSelect(row.key)}
                >
                  <Dynamic component={row.icon} />
                  <span class="config-item-text">
                    <b>{row.label}</b>
                    <span>{row.unsaved ? "Draft, not saved" : (row.note ?? row.about)}</span>
                  </span>
                  <Show when={row.side}>
                    <span class="config-item-size">{row.side}</span>
                  </Show>
                  <Show when={row.mark === "busy"}>
                    <Spinner />
                  </Show>
                  <Show when={row.mark === "needs"}>
                    <span class="config-needs" aria-hidden="true" />
                  </Show>
                  <Show when={row.mark === "bad"}>
                    <span class="config-tone bad" aria-hidden="true" />
                  </Show>
                  <Show when={row.unsaved}>
                    <span class="config-unsaved" role="img" aria-label="Not saved" />
                  </Show>
                </button>
              )}
            </For>
          </>
        )}
      </For>
      {props.children}
    </section>
  );
}
