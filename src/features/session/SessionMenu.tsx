import { For, onCleanup, onMount, Show, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { AllowIcon } from "../../ui/commandIcons";
import { exitOnClose } from "../../ui/motion";
import "../../ui/Menu.css";
import "./SessionMenu.css";
import { createTypeAhead } from "../../ui/typeAhead";

export interface MenuAction {
  label: string;
  icon?: JSX.Element;
  shortcut?: string;
  /** Quiet text at the end, such as a count. */
  note?: string;
  danger?: boolean;
  disabledReason?: string;
  /** Starts a new group with a line above it. */
  separated?: boolean;
  /** Starts a new group with these words above it. */
  heading?: string;
  /** One of several to choose from: whether it is the one now. */
  checked?: boolean;
  run(): void;
}

const EDGE = 8;

// Fixed to the window, so the scrolling session list can't clip it.
export function SessionMenu(props: {
  label: string;
  at: { x: number; y: number };
  trigger?: HTMLElement;
  actions: MenuAction[];
  /** Shows the label above the choices. */
  heading?: boolean;
  class?: string;
  /** Grows with long labels, such as file paths. */
  wide?: boolean;
  onClose(refocus: boolean): void;
}) {
  let menu!: HTMLDivElement;
  const items = () => [...menu.querySelectorAll<HTMLElement>("[role^=menuitem]:not([aria-disabled=true])")];

  const onOutside = (e: Event) => {
    const target = e.target as Node;
    if (!menu.contains(target) && !props.trigger?.contains(target)) props.onClose(false);
  };
  const onLeave = () => props.onClose(false);

  onMount(() => {
    // Not the bounding box, which is smaller while the menu opens.
    const { offsetWidth: width, offsetHeight: height } = menu;
    menu.style.left = `${Math.max(EDGE, Math.min(props.at.x, innerWidth - width - EDGE))}px`;
    menu.style.top = `${Math.max(EDGE, Math.min(props.at.y, innerHeight - height - EDGE))}px`;
    addEventListener("pointerdown", onOutside, true);
    addEventListener("scroll", onOutside, true);
    addEventListener("blur", onLeave);
    addEventListener("resize", onLeave);
    items()[0]?.focus();
  });
  onCleanup(() => {
    removeEventListener("pointerdown", onOutside, true);
    removeEventListener("scroll", onOutside, true);
    removeEventListener("blur", onLeave);
    removeEventListener("resize", onLeave);
  });

  const typeAhead = createTypeAhead();

  const onKeyDown = (e: KeyboardEvent) => {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    const focusAt = (i: number) => list[(i + list.length) % list.length]?.focus();
    if (e.key === "ArrowDown") focusAt(index + 1);
    else if (e.key === "ArrowUp") focusAt(index - 1);
    else if (e.key === "Home") focusAt(0);
    else if (e.key === "End") focusAt(-1);
    else if (e.key === "Escape") props.onClose(true);
    else if (e.key === "Tab") props.onClose(false);
    else return void typeAhead(e, list);
    e.preventDefault();
  };

  const pick = (action: MenuAction) => {
    if (action.disabledReason) return;
    props.onClose(true);
    action.run();
  };

  return (
    <Portal>
      <div
        class={`menu session-menu ${props.class ?? ""}`}
        classList={{ wide: props.wide }}
        role="menu"
        aria-label={props.label}
        ref={(el) => {
          menu = el;
          exitOnClose(el, document.body);
        }}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Show when={props.heading}>
          <div class="menu-heading" aria-hidden="true">
            {props.label}
          </div>
        </Show>
        <For each={props.actions}>
          {(action) => (
            <>
              <Show when={action.danger || action.separated || action.heading}>
                <div class="menu-sep" role="separator" />
              </Show>
              <Show when={action.heading}>
                <div class="menu-heading" aria-hidden="true">
                  {action.heading}
                </div>
              </Show>
              <button
                type="button"
                role={action.checked === undefined ? "menuitem" : "menuitemradio"}
                aria-checked={action.checked}
                aria-label={action.heading && `${action.heading}: ${action.label}`}
                class="menu-item"
                classList={{ danger: action.danger }}
                aria-disabled={action.disabledReason ? "true" : undefined}
                data-tip={action.disabledReason}
                onClick={() => pick(action)}
              >
                <span class="menu-icon" aria-hidden="true">
                  {action.checked ? <AllowIcon /> : action.icon}
                </span>
                <span class="menu-text">{action.label}</span>
                <Show when={action.note}>
                  <span class="menu-note">{action.note}</span>
                </Show>
                <Show when={action.shortcut}>
                  <kbd class="menu-kbd">{action.shortcut}</kbd>
                </Show>
              </button>
            </>
          )}
        </For>
      </div>
    </Portal>
  );
}
