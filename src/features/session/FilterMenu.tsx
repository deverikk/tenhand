import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { AllowIcon } from "../../ui/commandIcons";
import { exitOnClose } from "../../ui/motion";
import type { SessionSummary } from "./history";
import {
  AGE_LABELS,
  AGES,
  branchesOf,
  SORT_LABELS,
  SORTS,
  STATE_LABELS,
  STATES,
  toggleState,
  type SessionFilter,
  type SessionSort,
  type SessionState,
} from "./sessionFilter";
import "../../ui/Menu.css";
import "./SessionMenu.css";
import "./FilterMenu.css";

const EDGE = 8;
const GAP = 4;

type Sub = "branch" | "age";

const itemsIn = (menu: HTMLElement) =>
  [...menu.querySelectorAll<HTMLElement>("input, [role^=menuitem]")].filter((item) => !item.ariaDisabled);

/** Stays open while you tick, so the list can be seen changing. */
export function FilterMenu(props: {
  trigger: HTMLElement;
  sessions: SessionSummary[];
  statesOf(session: SessionSummary): SessionState[];
  filter: SessionFilter;
  sort: SessionSort | null;
  onFilter(filter: SessionFilter): void;
  onSort(sort: SessionSort): void;
  onClose(refocus: boolean): void;
}) {
  let menu!: HTMLDivElement;
  let subMenu: HTMLDivElement | undefined;
  const [sub, setSub] = createSignal<{ kind: Sub; from: HTMLElement } | null>(null);
  const [typed, setTyped] = createSignal(props.filter.branch);

  const counts = createMemo(() => {
    const found = props.sessions.map(props.statesOf);
    return Object.fromEntries(STATES.map((state) => [state, found.filter((states) => states.includes(state)).length]));
  });
  const branches = createMemo(() => branchesOf(props.sessions));
  const matching = () => branches().filter((branch) => branch.toLowerCase().includes(typed().trim().toLowerCase()));

  const onOutside = (e: Event) => {
    const target = e.target as Node;
    if (![menu, subMenu, props.trigger].some((part) => part?.contains(target))) props.onClose(false);
  };
  const onLeave = () => props.onClose(false);

  const place = (el: HTMLElement, x: number, y: number) => {
    el.style.left = `${Math.max(EDGE, Math.min(x, innerWidth - el.offsetWidth - EDGE))}px`;
    el.style.top = `${Math.max(EDGE, Math.min(y, innerHeight - el.offsetHeight - EDGE))}px`;
  };

  onMount(() => {
    const box = props.trigger.getBoundingClientRect();
    place(menu, box.left, box.bottom + GAP);
    addEventListener("pointerdown", onOutside, true);
    addEventListener("blur", onLeave);
    addEventListener("resize", onLeave);
    itemsIn(menu)[0]?.focus();
  });
  onCleanup(() => {
    removeEventListener("pointerdown", onOutside, true);
    removeEventListener("blur", onLeave);
    removeEventListener("resize", onLeave);
  });

  const closeSub = () => {
    sub()?.from.focus();
    setSub(null);
  };

  const openSub = (kind: Sub, from: HTMLElement) => {
    if (sub()?.kind === kind) return closeSub();
    setTyped(props.filter.branch);
    setSub({ kind, from });
    queueMicrotask(() => {
      if (!subMenu) return;
      place(subMenu, menu.offsetLeft + menu.offsetWidth + GAP, menu.offsetTop + from.offsetTop - 5);
      itemsIn(subMenu)[0]?.focus();
    });
  };

  const pickBranch = (branch: string) => {
    props.onFilter({ ...props.filter, branch });
    closeSub();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const inSub = !!subMenu?.contains(e.target as Node);
    const typing = e.target instanceof HTMLInputElement;
    const list = itemsIn(inSub ? subMenu! : menu);
    const index = list.indexOf(document.activeElement as HTMLElement);
    const focusAt = (i: number) => list[(i + list.length) % list.length]?.focus();
    if (e.key === "ArrowDown") focusAt(index + 1);
    else if (e.key === "ArrowUp") focusAt(index - 1);
    else if (e.key === "Home" && !typing) focusAt(0);
    else if (e.key === "End" && !typing) focusAt(-1);
    else if (e.key === "ArrowRight" && !inSub && list[index]?.ariaHasPopup) list[index].click();
    else if ((e.key === "ArrowLeft" && inSub && !typing) || (e.key === "Escape" && inSub)) closeSub();
    else if (e.key === "Escape") props.onClose(true);
    else if (e.key === "Tab") props.onClose(true);
    else if (e.key === "Enter" && typing) pickBranch(typed().trim());
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const Choice = (choice: { label: string; on: boolean; radio?: boolean; onPick(): void }) => (
    <button
      type="button"
      role={choice.radio ? "menuitemradio" : "menuitem"}
      aria-checked={choice.radio ? choice.on : undefined}
      class="menu-item"
      onClick={() => choice.onPick()}
    >
      <span class="menu-icon" aria-hidden="true">
        {choice.on && <AllowIcon />}
      </span>
      <span class="menu-text">{choice.label}</span>
    </button>
  );

  const SubRow = (row: { kind: Sub; label: string; value: string; none?: string }) => (
    <button
      type="button"
      role="menuitem"
      class="menu-item"
      aria-haspopup="menu"
      aria-expanded={sub()?.kind === row.kind}
      aria-disabled={row.none ? "true" : undefined}
      data-tip={row.none}
      onClick={(e) => !row.none && openSub(row.kind, e.currentTarget)}
    >
      <span class="menu-icon" />
      <span class="menu-text">{row.label}</span>
      <span class="menu-note filter-value">{row.value}</span>
      <svg class="filter-more" viewBox="0 0 16 16" aria-hidden="true">
        <path d="m6 3.5 4.5 4.5L6 12.5" />
      </svg>
    </button>
  );

  return (
    <Portal>
      <div
        class="menu session-menu filter-menu"
        role="menu"
        aria-label="Filter and sort"
        ref={(el) => {
          menu = el;
          exitOnClose(el, document.body);
        }}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div class="menu-heading" aria-hidden="true">
          Show only
        </div>
        <For each={STATES}>
          {(state) => {
            const on = () => props.filter.states.includes(state);
            return (
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={on()}
                class="menu-item"
                onClick={() => props.onFilter(toggleState(props.filter, state))}
              >
                <span class="session-check" classList={{ on: on() }} aria-hidden="true">
                  <svg viewBox="0 0 16 16">
                    <path d="M3.5 8.5l3 3 6-7" />
                  </svg>
                </span>
                <span class="menu-text">{STATE_LABELS[state]}</span>
                <span class="menu-note">{counts()[state]}</span>
              </button>
            );
          }}
        </For>
        <SubRow
          kind="branch"
          label="Branch"
          value={props.filter.branch}
          none={branches().length || props.filter.branch ? undefined : "No session here has a branch of its own"}
        />
        <SubRow kind="age" label="Last active" value={props.filter.age ? AGE_LABELS[props.filter.age] : ""} />
        <div class="menu-sep" role="separator" />
        <div class="menu-heading" aria-hidden="true">
          Sort by
        </div>
        <For each={SORTS}>
          {(sort) => (
            <Choice
              radio
              label={SORT_LABELS[sort]}
              on={(props.sort ?? "active") === sort}
              onPick={() => props.onSort(sort)}
            />
          )}
        </For>
      </div>
      <Show when={sub()}>
        {(open) => (
          <div
            class="menu session-menu filter-sub"
            role="menu"
            aria-label={open().kind === "branch" ? "Branch" : "Last active"}
            ref={subMenu}
            onKeyDown={onKeyDown}
            onContextMenu={(e) => e.preventDefault()}
          >
            <Show
              when={open().kind === "branch"}
              fallback={
                <>
                  <Choice
                    radio
                    label="Any time"
                    on={!props.filter.age}
                    onPick={() => {
                      props.onFilter({ ...props.filter, age: null });
                      closeSub();
                    }}
                  />
                  <For each={AGES}>
                    {(age) => (
                      <Choice
                        radio
                        label={AGE_LABELS[age]}
                        on={props.filter.age === age}
                        onPick={() => {
                          props.onFilter({ ...props.filter, age });
                          closeSub();
                        }}
                      />
                    )}
                  </For>
                </>
              }
            >
              <input
                class="filter-branch"
                aria-label="Part of a branch's name"
                placeholder="Part of a name, like feat/"
                spellcheck={false}
                value={typed()}
                onInput={(e) => setTyped(e.currentTarget.value)}
              />
              <Show when={props.filter.branch}>
                <Choice label="Any branch" on={false} onPick={() => pickBranch("")} />
              </Show>
              <div class="filter-branches">
                <For
                  each={matching()}
                  fallback={<p class="filter-none">No session is on a branch with “{typed().trim()}” in its name</p>}
                >
                  {(branch) => (
                    <Choice label={branch} on={props.filter.branch === branch} onPick={() => pickBranch(branch)} />
                  )}
                </For>
              </div>
            </Show>
          </div>
        )}
      </Show>
    </Portal>
  );
}
