import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { AllowIcon, FolderIcon } from "../../ui/commandIcons";
import { exitOnClose } from "../../ui/motion";
import type { SessionGroup } from "./sessionGroups";
import "../../ui/Menu.css";
import "./SessionMenu.css";
import "./FilterMenu.css";

const EDGE = 8;

/** Where to move sessions to: out of their group, to another one or to a new one. */
export function GroupPicker(props: {
  at: { x: number; y: number };
  groups: SessionGroup[];
  /** The group they are all in, or null when none is in one. */
  current: string | null | undefined;
  onPick(group: string | null): void;
  onClose(refocus: boolean): void;
}) {
  let menu!: HTMLDivElement;
  const [name, setName] = createSignal("");
  const items = () => [...menu.querySelectorAll<HTMLElement>("input, [role^=menuitem]")];

  const onOutside = (e: Event) => !menu.contains(e.target as Node) && props.onClose(false);
  const onLeave = () => props.onClose(false);

  onMount(() => {
    menu.style.left = `${Math.max(EDGE, Math.min(props.at.x, innerWidth - menu.offsetWidth - EDGE))}px`;
    menu.style.top = `${Math.max(EDGE, Math.min(props.at.y, innerHeight - menu.offsetHeight - EDGE))}px`;
    addEventListener("pointerdown", onOutside, true);
    addEventListener("blur", onLeave);
    addEventListener("resize", onLeave);
    (props.groups.length ? items()[0] : items().at(-1))?.focus();
  });
  onCleanup(() => {
    removeEventListener("pointerdown", onOutside, true);
    removeEventListener("blur", onLeave);
    removeEventListener("resize", onLeave);
  });

  const pick = (group: string | null) => {
    if (group !== props.current) props.onPick(group);
    props.onClose(true);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    const focusAt = (i: number) => list[(i + list.length) % list.length]?.focus();
    if (e.key === "ArrowDown") focusAt(index + 1);
    else if (e.key === "ArrowUp") focusAt(index - 1);
    else if (e.key === "Escape" || e.key === "Tab") props.onClose(true);
    else if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
      if (name().trim()) pick(name());
    } else return;
    e.preventDefault();
  };

  return (
    <Portal>
      <div
        class="menu session-menu"
        role="menu"
        aria-label="Move to a group"
        ref={(el) => {
          menu = el;
          exitOnClose(el, document.body);
        }}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Show when={props.groups.length}>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={props.current === null}
            class="menu-item"
            onClick={() => pick(null)}
          >
            <span class="menu-icon" aria-hidden="true">
              {props.current === null && <AllowIcon />}
            </span>
            <span class="menu-text">No group</span>
          </button>
          <div class="group-choices">
            <For each={props.groups}>
              {(group) => (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={props.current === group.name}
                  class="menu-item"
                  onClick={() => pick(group.name)}
                >
                  <span class="menu-icon" aria-hidden="true">
                    {props.current === group.name ? <AllowIcon /> : <FolderIcon />}
                  </span>
                  <span class="menu-text">{group.name}</span>
                  <span class="menu-note">{group.sessions.length}</span>
                </button>
              )}
            </For>
          </div>
          <div class="menu-sep" role="separator" />
        </Show>
        <input
          class="filter-branch group-new"
          aria-label="Name of a new group"
          placeholder="New group, then Enter"
          maxLength={120}
          value={name()}
          onInput={(e) => setName(e.currentTarget.value)}
        />
      </div>
    </Portal>
  );
}
