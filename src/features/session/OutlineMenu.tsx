import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { withShortcut } from "../../core";
import { timeOfDay } from "../../core/clock";
import { exitOnClose } from "../../ui/motion";
import type { Turn } from "./messages";
import { chaptersOf } from "./outline";
import "../../ui/Menu.css";
import "./OutlineMenu.css";

const EDGE = 8;

function Outline(props: {
  turns: readonly Turn[];
  trigger: HTMLElement;
  reading: string | null;
  onPick(turnId: string): void;
  onClose(refocus: boolean): void;
}) {
  let panel!: HTMLDivElement;
  let filter!: HTMLInputElement;
  const [query, setQuery] = createSignal("");
  const chapters = createMemo(() => chaptersOf(props.turns, Date.now()));
  const shown = createMemo(() => {
    const wanted = query().trim().toLowerCase();
    return wanted ? chapters().filter(({ said }) => said.toLowerCase().includes(wanted)) : chapters();
  });
  const items = () => [...panel.querySelectorAll<HTMLElement>(".outline-item")];

  const onOutside = (e: Event) => {
    const target = e.target as Node;
    if (!panel.contains(target) && !props.trigger.contains(target)) props.onClose(false);
  };
  const onLeave = () => props.onClose(false);
  onMount(() => {
    const box = props.trigger.getBoundingClientRect();
    panel.style.top = `${box.bottom + 6}px`;
    panel.style.left = `${Math.max(EDGE, Math.min(box.right, innerWidth - EDGE) - panel.offsetWidth)}px`;
    panel.style.maxHeight = `${Math.min(480, innerHeight - box.bottom - 6 - EDGE)}px`;
    addEventListener("pointerdown", onOutside, true);
    addEventListener("resize", onLeave);
    panel.querySelector("[aria-current=true]")?.scrollIntoView({ block: "center" });
    filter.focus({ preventScroll: true });
  });
  onCleanup(() => {
    removeEventListener("pointerdown", onOutside, true);
    removeEventListener("resize", onLeave);
  });

  const onKeyDown = (e: KeyboardEvent) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") props.onClose(true);
    else if (e.key === "ArrowDown") {
      const from = at < 0 ? list.findIndex((item) => item.ariaCurrent === "true") : at;
      list[Math.min(from + 1, list.length - 1)]?.focus();
    } else if (e.key === "ArrowUp") {
      if (at <= 0) filter.focus();
      else list[at - 1].focus();
    } else if (e.key === "Enter" && at < 0) list[0]?.click();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <Portal>
      <div
        class="menu outline-menu"
        role="dialog"
        aria-label="Your messages"
        ref={(el) => {
          panel = el;
          exitOnClose(el, document.body);
        }}
        onKeyDown={onKeyDown}
      >
        <div class="outline-head">
          <input
            ref={filter}
            type="text"
            placeholder="Filter your messages"
            aria-label="Filter your messages"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <span class="outline-count" role="status">
            {query().trim() ? `${shown().length} of ${chapters().length}` : chapters().length}
          </span>
        </div>
        <div class="outline-list">
          <For each={shown()} fallback={<p class="outline-none">No message has that in it</p>}>
            {(chapter) => (
              <>
                <Show when={!query().trim() && chapter.day}>
                  <div class="menu-label">{chapter.day}</div>
                </Show>
                <button
                  type="button"
                  class="outline-item"
                  aria-current={chapter.turnId === props.reading ? "true" : undefined}
                  onClick={() => {
                    props.onClose(false);
                    props.onPick(chapter.turnId);
                  }}
                >
                  <span class="outline-said">{chapter.said}</span>
                  <Show when={chapter.outcome}>
                    <span class="outline-outcome">{chapter.outcome}</span>
                  </Show>
                  <Show when={chapter.at !== null}>
                    <time>{timeOfDay(chapter.at!)}</time>
                  </Show>
                </button>
              </>
            )}
          </For>
        </div>
      </div>
    </Portal>
  );
}

/** The reader's own messages, as the chapters of a long session. */
export function OutlineMenu(props: {
  turns: readonly Turn[];
  reading(): string | null;
  onPick(turnId: string): void;
  onOpener(open: () => void): void;
}) {
  let button!: HTMLButtonElement;
  const [reading, setReading] = createSignal<{ id: string | null } | null>(null);
  const toggle = () => setReading(reading() ? null : { id: props.reading() });
  props.onOpener(toggle);
  return (
    <>
      <button
        type="button"
        class="header-button"
        ref={button}
        aria-label="Your messages"
        aria-haspopup="dialog"
        aria-expanded={!!reading()}
        data-tip={withShortcut("Your messages", "session.current.outline")}
        onClick={toggle}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M6 4h7.5M6 8h7.5M6 12h7.5M2.8 4h.01M2.8 8h.01M2.8 12h.01" />
        </svg>
      </button>
      <Show when={reading()}>
        {(at) => (
          <Outline
            turns={props.turns}
            trigger={button}
            reading={at().id}
            onPick={props.onPick}
            onClose={(refocus) => {
              setReading(null);
              if (refocus) button.focus();
            }}
          />
        )}
      </Show>
    </>
  );
}
