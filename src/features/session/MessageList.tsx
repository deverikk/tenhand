import { createVirtualizer } from "@tanstack/solid-virtual";
import { createSignal, For, Show } from "solid-js";
import { Markdown } from "./Markdown";
import { Thinking, type ThinkingBlock } from "./Thinking";
import { ToolCard, type ToolCall } from "./ToolCard";

export type TurnStatus = "running" | "done" | "failed" | "stopped";

export type TurnItem = { kind: "text"; text: string } | ToolCall | ThinkingBlock;

export interface Turn {
  id: string;
  prompt: string;
  items: TurnItem[];
  streaming: string;
  status: TurnStatus;
  detail: string;
}

const ESTIMATED_TURN_HEIGHT = 240;
const LIST_PADDING_START = 32;
const LIST_PADDING_END = 16;
const TURN_GAP = 32;

const showsProgress = (turn: Turn) => {
  const last = turn.items.at(-1);
  return (last?.kind === "tool" && last.status === "running") || (last?.kind === "thinking" && last.live);
};

interface TurnViewProps {
  turn: Turn;
  enter: boolean;
  first: boolean;
  expanded: ReadonlyMap<string, boolean>;
  onToggle(id: string, open: boolean): void;
}

function TurnView(props: TurnViewProps) {
  return (
    <div class="turn" classList={{ enter: props.enter, first: props.first }}>
      <div class="message user">
        <p>{props.turn.prompt}</p>
      </div>
      <div class="message assistant">
        <For each={props.turn.items}>
          {(item) => {
            if (item.kind === "text") return <Markdown text={item.text} />;
            // Thinking stays open while it streams unless the reader closes it.
            const open = () => props.expanded.get(item.id) ?? (item.kind === "thinking" && item.live);
            const toggle = () => props.onToggle(item.id, !open());
            return item.kind === "tool" ? (
              <ToolCard tool={item} open={open()} onToggle={toggle} />
            ) : (
              <Thinking block={item} open={open()} onToggle={toggle} />
            );
          }}
        </For>
        <Show when={props.turn.streaming}>
          <Markdown text={props.turn.streaming} />
        </Show>
        <Show when={props.turn.status === "running" && !props.turn.streaming && !showsProgress(props.turn)}>
          <p class="meta" role="status">Working…</p>
        </Show>
        <Show when={props.turn.status !== "running" && props.turn.detail}>
          <p class="meta" classList={{ error: props.turn.status === "failed" }}>
            {props.turn.detail}
          </p>
        </Show>
      </div>
    </div>
  );
}

interface MessageListProps {
  turns: Turn[];
  scroller(): HTMLElement | undefined;
  onLayout(): void;
}

export function MessageList(props: MessageListProps) {
  // Rows unmount when scrolled away, so remember which turns already played their entrance.
  const seen = new Set<string>();
  const [expanded, setExpanded] = createSignal<ReadonlyMap<string, boolean>>(new Map());
  const toggle = (id: string, open: boolean) => setExpanded((current) => new Map(current).set(id, open));

  const virtualizer = createVirtualizer({
    get count() {
      return props.turns.length;
    },
    getScrollElement: () => props.scroller() ?? null,
    getItemKey: (index) => props.turns[index]?.id ?? index,
    estimateSize: () => ESTIMATED_TURN_HEIGHT,
    overscan: 3,
    paddingStart: LIST_PADDING_START,
    paddingEnd: LIST_PADDING_END,
    gap: TURN_GAP,
    onChange: () => props.onLayout(),
  });

  return (
    <ol class="messages" style={{ height: `${virtualizer.getTotalSize()}px` }}>
      <For each={virtualizer.getVirtualItems()}>
        {(row) => (
          <Show when={props.turns[row.index]} keyed>
            {(turn) => {
              const enter = !seen.has(turn.id);
              seen.add(turn.id);
              return (
                <li
                  data-index={row.index}
                  aria-posinset={row.index + 1}
                  aria-setsize={props.turns.length}
                  ref={(el) => queueMicrotask(() => virtualizer.measureElement(el))}
                  style={{ transform: `translateY(${row.start}px)` }}
                >
                  <TurnView
                    turn={turn}
                    enter={enter}
                    first={row.index === 0}
                    expanded={expanded()}
                    onToggle={toggle}
                  />
                </li>
              );
            }}
          </Show>
        )}
      </For>
    </ol>
  );
}
