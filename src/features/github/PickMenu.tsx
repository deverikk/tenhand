import { createEffect, createMemo, createSignal, createUniqueId, For, on, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { CheckMarkIcon } from "./icons";
import { matching, type Pick, type PickGroup } from "./pullEdit";
import "./PullEdit.css";

const GAP = 6;
const EDGE = 12;
const WIDTH = 320;
const ROOM = 300;

/** A list to search and pick from, opened at a button. It draws outside the page, so nothing cuts it off. */
export function PickMenu(props: {
  anchor: HTMLElement;
  label: string;
  placeholder: string;
  groups: PickGroup[];
  /** Given when several can be ticked. */
  ticked?: Set<string>;
  chosen?: string;
  loading?: boolean;
  error?: string;
  empty: string;
  foot?: string;
  onTyped?(text: string): void;
  onPick(pick: Pick): void;
  onClose(): void;
}) {
  let menu!: HTMLDivElement;
  let input!: HTMLInputElement;
  const id = createUniqueId();
  const [typed, setTyped] = createSignal("");
  const [active, setActive] = createSignal(0);
  const groups = createMemo(() => matching(props.groups, typed()));
  const picks = createMemo(() => groups().flatMap((group) => group.picks));
  const optionId = (index: number) => `${id}-${index}`;
  createEffect(on(typed, () => setActive(0), { defer: true }));

  const place = () => {
    const box = props.anchor.getBoundingClientRect();
    const below = innerHeight - box.bottom - GAP - EDGE;
    const above = box.top - GAP - EDGE;
    const up = below < ROOM && above > below;
    menu.style.left = `${Math.max(EDGE, Math.min(box.right - WIDTH, innerWidth - WIDTH - EDGE))}px`;
    menu.style.top = up ? "auto" : `${box.bottom + GAP}px`;
    menu.style.bottom = up ? `${innerHeight - box.top + GAP}px` : "auto";
    menu.style.maxHeight = `${Math.min(420, up ? above : below)}px`;
  };

  const close = (refocus: boolean) => {
    props.onClose();
    if (refocus) props.anchor.focus();
  };
  const outside = (event: PointerEvent) => {
    const target = event.target as Node;
    if (!menu.contains(target) && !props.anchor.contains(target)) close(false);
  };
  onMount(() => {
    place();
    input.focus();
    addEventListener("pointerdown", outside, true);
    addEventListener("resize", place);
    onCleanup(() => {
      removeEventListener("pointerdown", outside, true);
      removeEventListener("resize", place);
    });
  });

  const move = (to: number) => {
    const count = picks().length;
    if (!count) return;
    setActive((to + count) % count);
    menu.querySelector(`#${CSS.escape(optionId(active()))}`)?.scrollIntoView({ block: "nearest" });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown") move(active() + 1);
    else if (event.key === "ArrowUp") move(active() - 1);
    else if (event.key === "Enter") {
      const pick = picks()[active()];
      if (pick) props.onPick(pick);
    } else if (event.key === "Escape") close(true);
    else if (event.key === "Tab") return close(true);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <Portal>
      <div class="menu pick-menu" ref={menu} style={{ width: `${WIDTH}px` }} onKeyDown={onKeyDown}>
        <input
          ref={input}
          class="pick-find"
          role="combobox"
          aria-label={props.label}
          aria-expanded="true"
          aria-controls={id}
          aria-activedescendant={picks().length ? optionId(active()) : undefined}
          placeholder={props.placeholder}
          value={typed()}
          onInput={(event) => {
            setTyped(event.currentTarget.value);
            props.onTyped?.(event.currentTarget.value);
          }}
        />
        <div class="pick-list" role="listbox" id={id} aria-label={props.label} aria-multiselectable={!!props.ticked}>
          <For each={groups()}>
            {(group) => (
              <>
                <Show when={group.title}>
                  <p class="menu-label">{group.title}</p>
                </Show>
                <For each={group.picks}>
                  {(pick) => {
                    const index = () => picks().indexOf(pick);
                    const chosen = () => props.ticked?.has(pick.key) ?? pick.key === props.chosen;
                    return (
                      <div
                        class="pick"
                        classList={{ active: index() === active() }}
                        id={optionId(index())}
                        role="option"
                        aria-selected={chosen()}
                        onPointerMove={() => setActive(index())}
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={() => props.onPick(pick)}
                      >
                        <span class={props.ticked ? "pick-box" : "pick-mark"} aria-hidden="true">
                          <Show when={chosen()}>
                            <CheckMarkIcon />
                          </Show>
                        </span>
                        <span class="pick-name">{pick.name}</span>
                        <span class="pick-note">{pick.note}</span>
                      </div>
                    );
                  }}
                </For>
              </>
            )}
          </For>
          <Show when={!picks().length}>
            <p class="pick-none" role="status">
              {props.error ?? (props.loading ? "Asking GitHub…" : props.empty)}
            </p>
          </Show>
        </div>
        <Show when={props.foot}>
          <p class="pick-foot">{props.foot}</p>
        </Show>
      </div>
    </Portal>
  );
}
