import { Show } from "solid-js";
import { readDenial } from "../../../sidecar/src/denial.ts";
import { Markdown } from "./Markdown";
import { planOf, planSteps, stepCount } from "./plan";
import type { ToolCall } from "./ToolCard";

export function PlanCard(props: { tool: ToolCall; number: number; open: boolean; onToggle(): void }) {
  const denial = () => readDenial(props.tool.output);
  const summary = () => {
    const steps = planSteps(planOf(props.tool)).length;
    const outcome = denial() ? "sent back" : props.tool.status === "done" ? "approved" : "not answered";
    return steps ? `${stepCount(steps)}, ${outcome}` : outcome;
  };
  return (
    <Show when={props.tool.status !== "running"}>
      <div class="tool" classList={{ open: props.open }}>
        <button type="button" class="tool-head" aria-expanded={props.open} onClick={() => props.onToggle()}>
          <span class="tool-icon">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M6 4.5h7M6 8h7M6 11.5h7M3 4.5h.5M3 8h.5M3 11.5h.5" />
            </svg>
          </span>
          <span class="tool-name">Plan {props.number}</span>
          <span class="tool-summary plain">{summary()}</span>
          <svg class="tool-chevron" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M6 4l4 4-4 4" />
          </svg>
        </button>
        <Show when={props.open}>
          <div class="tool-body">
            <Markdown text={planOf(props.tool)} />
          </div>
        </Show>
      </div>
      <Show when={denial()?.reason}>
        {(reason) => (
          <div class="message user">
            <p>{reason()}</p>
          </div>
        )}
      </Show>
    </Show>
  );
}
