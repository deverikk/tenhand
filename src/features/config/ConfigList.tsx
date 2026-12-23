import { createSignal, For, Show, type Component, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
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
}

/** The left side of a section: a heading with + and the items in groups. */
export function ConfigList(props: {
  title: string;
  add: string;
  actions: MenuAction[];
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
          aria-haspopup="menu"
          ref={addButton}
          onClick={() => {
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
              actions={props.actions}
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
                    <span>{row.unsaved ? "Draft, not saved" : row.about}</span>
                  </span>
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
