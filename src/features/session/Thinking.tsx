import { Show } from "solid-js";
import { LiveLabel } from "./LiveLabel";
import { Markdown } from "./Markdown";
import "./Thinking.css";

export interface ThinkingBlock {
  kind: "thinking";
  id: string;
  text: string;
  live: boolean;
  startedAt: number;
  seconds?: number;
}

const thought = (block: ThinkingBlock) => (block.seconds ? `Thought for ${block.seconds}s` : "Thought");

export function Thinking(props: { block: ThinkingBlock; open: boolean; onToggle(): void }) {
  return (
    <div class="thinking" classList={{ open: props.open }}>
      <button
        type="button"
        class="thinking-head"
        aria-expanded={props.open}
        disabled={!props.block.text}
        onClick={() => props.onToggle()}
      >
        <Show when={props.block.live} fallback={<span>{thought(props.block)}</span>}>
          <LiveLabel text="Thinking…" />
        </Show>
        <svg class="thinking-chevron" classList={{ hidden: !props.block.text }} viewBox="0 0 16 16" aria-hidden="true">
          <path d="M6 4l4 4-4 4" />
        </svg>
      </button>
      <Show when={props.open && props.block.text}>
        <div class="thinking-body">
          <Markdown text={props.block.text} />
        </div>
      </Show>
    </div>
  );
}
