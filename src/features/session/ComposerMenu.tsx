import { createEffect, For, on, Show, type JSX } from "solid-js";
import { Skeleton } from "../../ui/Loading";
import "../../ui/Menu.css";
import "./ComposerMenu.css";

export interface MenuRow {
  id: string;
  label: JSX.Element;
  icon?: JSX.Element;
  detail?: JSX.Element;
  /** In a narrow pane, and out loud, only the chosen row says this. */
  about?: string;
  tag?: string;
  tip?: string;
}

export interface MenuGroup {
  title?: string;
  rows: MenuRow[];
  loading?: boolean;
  note?: JSX.Element;
}

export const rowId = (menu: string, index: number) => `${menu}-${index}`;

const GAP = 12;
const ENOUGH = 280;
const AROUND_LIST = 50;

function place(menu: HTMLElement) {
  const box = menu.parentElement!.getBoundingClientRect();
  let around = menu.parentElement!.parentElement;
  while (around && getComputedStyle(around).overflowY === "visible") around = around.parentElement;
  const edges = around?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
  const above = box.top - Math.max(edges.top, 0) - GAP;
  const below = Math.min(edges.bottom, innerHeight) - box.bottom - GAP;
  const under = above < ENOUGH && below > above;
  menu.classList.toggle("below", under);
  menu.style.setProperty("--room", `${(under ? below : above) - AROUND_LIST}px`);
}

const WAITING = ["34%", "52%", "43%"];

/** Opens over the message box, which keeps the keyboard. */
export function ComposerMenu(props: {
  id: string;
  label: string;
  groups: MenuGroup[];
  /** The chosen row, counted through all groups; -1 when there is none. */
  at: number;
  mono?: boolean;
  /** What Tab does, when it isn't filling in. */
  tabWord?: string;
  head?: JSX.Element;
  onAt(index: number): void;
  onPick(index: number): void;
}) {
  let list!: HTMLDivElement;
  const starts = () => {
    let next = 0;
    return props.groups.map(({ rows }) => (next += rows.length) - rows.length);
  };
  const chosen = () => props.groups.flatMap(({ rows }) => rows)[props.at];

  createEffect(
    on(
      () => [props.at, props.groups] as const,
      ([at]) => list.querySelector(`#${CSS.escape(rowId(props.id, at))}`)?.scrollIntoView({ block: "nearest" }),
    ),
  );

  return (
    <div
      class="composer-menu"
      classList={{ mono: props.mono }}
      ref={(el) => {
        queueMicrotask(() => place(el));
      }}
      onPointerDown={(e) => e.preventDefault()}
    >
      {props.head}
      <div class="composer-menu-list" role="listbox" id={props.id} aria-label={props.label} ref={list}>
        <For each={props.groups}>
          {(group, g) => (
            <div role="group" aria-label={group.title}>
              <Show when={group.title}>
                <p class="menu-label" aria-hidden="true">
                  {group.title}
                </p>
              </Show>
              <For each={group.rows}>
                {(row, i) => {
                  const index = () => starts()[g()] + i();
                  return (
                    <div
                      class="composer-menu-row"
                      role="option"
                      id={rowId(props.id, index())}
                      aria-selected={index() === props.at}
                      aria-description={row.about}
                      data-tip={row.tip}
                      onPointerMove={() => props.at !== index() && props.onAt(index())}
                      onClick={() => props.onPick(index())}
                    >
                      <Show when={row.icon}>
                        <span class="menu-icon" aria-hidden="true">
                          {row.icon}
                        </span>
                      </Show>
                      <span class="composer-menu-name">{row.label}</span>
                      <span class="composer-menu-detail">{row.detail}</span>
                      <Show when={row.tag}>
                        <span class="composer-menu-tag">{row.tag}</span>
                      </Show>
                    </div>
                  );
                }}
              </For>
              <Show when={group.loading}>
                <div class="composer-menu-waiting" role="status" aria-label="Loading">
                  <For each={WAITING}>{(width) => <Skeleton width={width} />}</For>
                </div>
              </Show>
              <Show when={group.note}>
                <div class="composer-menu-note">{group.note}</div>
              </Show>
            </div>
          )}
        </For>
      </div>
      <Show when={chosen()?.about}>
        <p class="composer-menu-about" aria-hidden="true">
          {chosen()!.about}
        </p>
      </Show>
      <Show when={props.groups.some(({ rows }) => rows.length)}>
        <div class="composer-menu-keys" aria-hidden="true">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> move
          </span>
          <span>
            <kbd>Tab</kbd> {props.tabWord ?? "fill in"}
          </span>
          <span>
            <kbd>Enter</kbd> choose
          </span>
          <span>
            <kbd>Esc</kbd> close
          </span>
        </div>
      </Show>
    </div>
  );
}
