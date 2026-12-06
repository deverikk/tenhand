import { For, Show } from "solid-js";

export type TurnStatus = "running" | "done" | "failed";

export interface Turn {
  id: string;
  prompt: string;
  replies: string[];
  streaming: string;
  status: TurnStatus;
  detail: string;
}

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
              <For each={turn.replies}>{(reply) => <p>{reply}</p>}</For>
              <Show when={turn.streaming}>
                <p>{turn.streaming}</p>
              </Show>
              <Show when={turn.status === "running" && !turn.streaming}>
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
