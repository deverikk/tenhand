import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { exitOnClose } from "../../ui/motion";
import { DIFF_KEYS, diffKeyAction, type DiffNav } from "./diffNav";
import "../../ui/Menu.css";
import "./DiffPosition.css";

const Arrow = (props: { up?: boolean }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={props.up ? "M4 10l4-4 4 4" : "M4 6l4 4 4-4"} />
  </svg>
);

function Arrows(props: { what: string; keys: [string, string?]; go(step: "next" | "previous"): void }) {
  const tip = (word: string, key?: string) => `${word} ${props.what}${key ? ` (${key})` : ""}`;
  return (
    <span class="diff-arrows">
      <button
        type="button"
        aria-label={tip("Previous")}
        data-tip={tip("Previous", props.keys[1])}
        onClick={() => props.go("previous")}
      >
        <Arrow up />
      </button>
      <button
        type="button"
        aria-label={tip("Next")}
        data-tip={tip("Next", props.keys[0])}
        onClick={() => props.go("next")}
      >
        <Arrow />
      </button>
    </span>
  );
}

const place = (index: number, count: number) => (index < 0 ? `${count}` : `${index + 1} of ${count}`);

/** Which change and comment you're at, with arrows that do what the keys do. */
export function DiffPosition(props: { nav: DiffNav }) {
  const nav = () => props.nav;
  const changes = () => {
    const [index, count] = [nav().index(), nav().count()];
    return index < 0 ? `${count} ${count === 1 ? "change" : "changes"}` : `Change ${place(index, count)}`;
  };
  return (
    <div class="diff-position">
      <Show
        when={nav().notice()}
        fallback={
          <Show when={nav().count()}>
            <span>{changes()}</span>
          </Show>
        }
      >
        <span class="diff-notice" role="status">
          {nav().notice()}
        </span>
      </Show>
      <Arrows what="change" keys={["J", "K"]} go={(step) => nav().change(step)} />
      <Show when={nav().commentCount()}>
        <div class="diff-comments">
          <span>
            {place(nav().commentIndex(), nav().commentCount())} {nav().commentCount() === 1 ? "comment" : "comments"}
          </span>
          <Arrows what="comment" keys={["N"]} go={(step) => nav().comment(step)} />
        </div>
      </Show>
    </div>
  );
}

const FIELD = "input:not([type=range]), textarea, select, [contenteditable=true]";
const OVERLAY = "[role=dialog], [role=alertdialog], [role=menu], [role=listbox], dialog[open]";

/** The diff itself is a read-only editor, so typing there isn't writing. */
function isWriting(target: Element | null) {
  const field = target?.closest(FIELD);
  return !!field && !(field.classList.contains("cm-content") && field.closest(".merge-host"));
}

/** Listens for the reading keys while `root` is on screen, and shows the list of them on "?". */
export function DiffKeys(props: { root(): HTMLElement | undefined; nav: DiffNav }) {
  const [help, setHelp] = createSignal(false);
  let panel: HTMLDivElement | undefined;

  const onKeyDown = (e: KeyboardEvent) => {
    if (help() && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      return setHelp(false);
    }
    const root = props.root();
    const target = e.target instanceof Element ? e.target : null;
    if (e.defaultPrevented || !root?.checkVisibility()) return;
    if (target && target !== document.body && !root.contains(target)) return;
    if (isWriting(target) || document.querySelector(OVERLAY)) return;
    const action = diffKeyAction(e);
    if (!action) return;
    e.preventDefault();
    if (action === "help") return setHelp(!help());
    setHelp(false);
    const { nav } = props;
    if (action === "nextChange") nav.change("next");
    else if (action === "previousChange") nav.change("previous");
    else if (action === "nextFile") nav.file("next");
    else if (action === "previousFile") nav.file("previous");
    else if (action === "nextComment") nav.comment("next");
    else if (action === "viewed") nav.viewed();
    else nav.commentHere();
  };
  const onPointerDown = (e: Event) => {
    if (!panel?.contains(e.target as Node)) setHelp(false);
  };
  onMount(() => {
    document.addEventListener("keydown", onKeyDown);
    addEventListener("pointerdown", onPointerDown, true);
  });
  onCleanup(() => {
    document.removeEventListener("keydown", onKeyDown);
    removeEventListener("pointerdown", onPointerDown, true);
  });

  const at = () => {
    const box = props.root()!.getBoundingClientRect();
    return { top: `${Math.max(box.top, 0) + 12}px`, left: `${box.right - 292}px` };
  };

  return (
    <Show when={help()}>
      <Portal>
        <div
          class="menu diff-keys"
          role="note"
          aria-label="Keys for reading a diff"
          style={at()}
          ref={(el) => {
            panel = el;
            exitOnClose(el, document.body);
          }}
        >
          <For each={DIFF_KEYS}>
            {(row) => (
              <div class="diff-keys-row">
                <span class="diff-keys-keys">
                  <For each={row.keys}>{(key) => <kbd>{key}</kbd>}</For>
                </span>
                {row.label}
              </div>
            )}
          </For>
        </div>
      </Portal>
    </Show>
  );
}
