import { For, Show } from "solid-js";
import { Markdown } from "./Markdown";
import { ToolCard, type ToolCall } from "./ToolCard";

export type TurnStatus = "running" | "done" | "failed" | "stopped";

export type TurnItem = { kind: "text"; text: string } | ToolCall;

export interface Turn {
  id: string;
  prompt: string;
  items: TurnItem[];
  streaming: string;
  status: TurnStatus;
  detail: string;
}

const toolRunning = (turn: Turn) => {
  const last = turn.items.at(-1);
  return last?.kind === "tool" && last.status === "running";
};

export function MessageList(props: { turns: Turn[] }) {
  return (
    <ol class="messages">
      <For each={props.turns}>
        {(turn) => (
          <li class="turn">
            <div class="message user">
              <p>{turn.prompt}</p>
            </div>
            <div class="message assistant">
              <For each={turn.items}>
                {(item) => (item.kind === "tool" ? <ToolCard tool={item} /> : <Markdown text={item.text} />)}
              </For>
              <Show when={turn.streaming}>
                <Markdown text={turn.streaming} />
              </Show>
              <Show when={turn.status === "running" && !turn.streaming && !toolRunning(turn)}>
                <p class="meta" role="status">Working…</p>
              </Show>
              <Show when={turn.status !== "running" && turn.detail}>
                <p class="meta" classList={{ error: turn.status === "failed" }}>
                  {turn.detail}
                </p>
              </Show>
            </div>
          </li>
        )}
      </For>
    </ol>
  );
}
