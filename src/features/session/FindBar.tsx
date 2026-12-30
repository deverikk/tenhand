import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import { createSearch, placesOf, sameMatch, type Match } from "./findInChat";
import type { Turn } from "./messages";
import type { Earlier } from "./runs";
import "./FindBar.css";

const ALL = "chat-find";
const CURRENT = "chat-find-current";
// A row that comes into view is measured a little later, which can move it.
const SETTLE_MS = [50, 200, 400];
const PAINT_MS = 16;

/** Reaches parts of the chat that aren't on screen. */
export interface ChatReach {
  show(turnId: string): void;
  row(turnId: string): Element | null;
  /** Opens the folds around a part of a turn, and gives back a way to close them again. */
  unfold(turnId: string, block: string): () => void;
  /** The turn at the top of the chat, and whether its message has gone out of view. */
  reading(): { turnId: string; inside: boolean } | null;
}

function rangesIn(block: Element, query: string): Range[] {
  const nodes: { node: Text; from: number }[] = [];
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, (node) =>
    // Buttons and names around a block are not part of what was said.
    node.parentElement?.closest(".block-ui, .math, .diagram-block")
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_ACCEPT,
  );
  let text = "";
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    nodes.push({ node, from: text.length });
    text += node.data;
  }
  const spot = (at: number) => {
    const holder = nodes.filter(({ from }) => from <= at).at(-1)!;
    return [holder.node, at - holder.from] as const;
  };
  return placesOf(text, query).map((at) => {
    const range = new Range();
    range.setStart(...spot(at));
    const [node, last] = spot(at + query.length - 1);
    range.setEnd(node, last + 1);
    return range;
  });
}

const Arrow = (props: { up?: boolean }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={props.up ? "m4 10 4-4 4 4" : "m4 6 4 4 4-4"} />
  </svg>
);

export function FindBar(props: {
  turns: Turn[];
  /** Whether there is more of the chat than these turns, and what becomes of it. */
  earlier: Earlier["state"] | null;
  onEarlier(): void;
  start: string;
  reach: ChatReach;
  scroller(): HTMLElement | undefined;
  onMove(): void;
  onClose(): void;
  /** Hands over a way to go back to the box, for when it is asked for again. */
  onFocus(focus: () => void): void;
}) {
  let input!: HTMLInputElement;
  const search = createSearch();
  const [query, setQuery] = createSignal(props.start);
  const [steps, setSteps] = createSignal(false);
  const [at, setAt] = createSignal<Match | undefined>();
  const matches = createMemo(() => search(props.turns, query(), steps()));
  const looking = () => !!query().trim() && (props.earlier === "idle" || props.earlier === "loading");
  createEffect(() => looking() && props.earlier === "idle" && props.onEarlier());
  const index = () => matches().findIndex((match) => sameMatch(match, at()));

  let refold: (() => void) | null = null;
  const closeFolds = () => {
    refold?.();
    refold = null;
  };

  const blockOf = (match: Match) =>
    props.reach.row(match.turnId)?.querySelector(`[data-block="${CSS.escape(match.block)}"]`) ?? null;
  const rangeOf = (match: Match) => {
    const ranges = [blockOf(match)].flatMap((block) => (block ? rangesIn(block, query()) : []));
    return ranges[Math.min(match.nth, ranges.length - 1)];
  };

  let outlined: Element | null = null;
  const outline = (block: Element | null) => {
    if (block === outlined) return;
    outlined?.classList.remove("find-here");
    block?.classList.add("find-here");
    outlined = block;
  };

  const paint = () => {
    const blocks = [...(props.scroller()?.querySelectorAll("[data-block]") ?? [])].filter(
      (block) => steps() || !block.classList.contains("tool"),
    );
    const current = at();
    const range = current && rangeOf(current);
    CSS.highlights.set(ALL, new Highlight(...(query() ? blocks.flatMap((block) => rangesIn(block, query())) : [])));
    const mark = new Highlight(...(range ? [range] : []));
    mark.priority = 1;
    CSS.highlights.set(CURRENT, mark);
    // A step can match in text its card doesn't show, such as what a file held.
    outline(current?.step && !range ? blockOf(current) : null);
  };
  let painting: ReturnType<typeof setTimeout> | undefined;
  const repaint = () => {
    clearTimeout(painting);
    painting = setTimeout(paint, PAINT_MS);
  };

  let settling: ReturnType<typeof setTimeout>[] = [];
  const bringIntoView = (match: Match) => {
    const block = blockOf(match);
    const place = rangeOf(match)?.startContainer.parentElement ?? block;
    if (!place) return false;
    if (place.closest(".table-rest")) place.closest(".table-block")?.classList.add("whole");
    place.scrollIntoView({ block: "center" });
    return true;
  };
  const go = (match: Match | undefined) => {
    closeFolds();
    settling.forEach(clearTimeout);
    setAt(match);
    if (!match) return;
    props.onMove();
    refold = props.reach.unfold(match.turnId, match.block);
    if (!blockOf(match)) props.reach.show(match.turnId);
    settling = SETTLE_MS.map((ms) => setTimeout(() => bringIntoView(match), ms));
  };
  const move = (by: number) => {
    const all = matches();
    if (all.length) go(all[(Math.max(index(), 0) + by + all.length) % all.length]);
  };

  const wanted = createMemo(() => `${steps()} ${query()}`);
  createEffect(on(wanted, () => go(matches().at(-1))));
  // The first match can come with an earlier part of the chat.
  createEffect(
    on([matches, looking], ([all], before) => {
      if (before?.[1] && !before[0].length && all.length) go(all.at(-1));
    }),
  );
  // Something that was found can go away, such as when Claude's steps fold.
  createEffect(() => {
    if (matches().length && index() < 0) setAt(matches().at(-1));
  });
  createEffect(on([matches, at], repaint));

  onMount(() => {
    const focus = () => {
      input.focus();
      input.select();
    };
    props.onFocus(focus);
    focus();
    const list = props.scroller();
    const observer = new MutationObserver(repaint);
    if (list) observer.observe(list, { childList: true, subtree: true, characterData: true });
    onCleanup(() => observer.disconnect());
  });
  onCleanup(() => {
    settling.forEach(clearTimeout);
    clearTimeout(painting);
    outline(null);
    CSS.highlights.delete(ALL);
    CSS.highlights.delete(CURRENT);
  });

  const count = () => {
    if (!query().trim()) return "";
    if (matches().length) return `${index() + 1} of ${matches().length}`;
    return looking() ? "Looking" : props.earlier ? "" : "No matches";
  };

  return (
    <div class="find-bar" role="search" aria-label="Find in this chat">
      <input
        ref={input}
        type="text"
        placeholder="Find"
        aria-label="Find in this chat"
        value={query()}
        onInput={(e) => setQuery(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.isComposing) return;
          if (e.key === "Enter") move(e.shiftKey ? -1 : 1);
          else if (e.key === "Escape") {
            e.stopPropagation();
            props.onClose();
          } else return;
          e.preventDefault();
        }}
      />
      <span class="find-bar-count" role="status">
        {count()}
      </span>
      <button type="button" aria-label="Previous match" disabled={!matches().length} onClick={() => move(-1)}>
        <Arrow up />
      </button>
      <button type="button" aria-label="Next match" disabled={!matches().length} onClick={() => move(1)}>
        <Arrow />
      </button>
      <button
        type="button"
        class="find-bar-steps"
        aria-pressed={steps()}
        data-tip="Also look in commands, output and file names"
        onClick={() => setSteps((on) => !on)}
      >
        Steps too
      </button>
      <button type="button" aria-label="Close" onClick={() => props.onClose()}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4.5 4.5 7 7m0-7-7 7" />
        </svg>
      </button>
      <Show when={looking()}>
        <div class="find-bar-none">
          <span>Looking through earlier messages</span>
          <Spinner />
        </div>
      </Show>
      <Show when={query().trim() && props.earlier === "failed"}>
        <div class="find-bar-none">
          <span role="alert">Couldn't look through earlier messages.</span>
          <button type="button" onClick={() => props.onEarlier()}>
            Try again
          </button>
        </div>
      </Show>
      <Show when={query().trim() && !matches().length && !steps() && !props.earlier}>
        <div class="find-bar-none">
          <span>Nothing in messages and answers.</span>
          <button type="button" onClick={() => setSteps(true)}>
            Look in steps too
          </button>
        </div>
      </Show>
    </div>
  );
}
