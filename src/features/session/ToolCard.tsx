import { Match, Switch } from "solid-js";
import { toolLabel } from "./tools";

export type ToolStatus = "running" | "done" | "failed";

export interface ToolCall {
  kind: "tool";
  id: string;
  name: string;
  summary: string;
  status: ToolStatus;
}

const STATUS_LABEL: Record<ToolStatus, string> = { running: "Running", done: "Done", failed: "Failed" };

export function ToolCard(props: { tool: ToolCall }) {
  return (
    <div class="tool" data-status={props.tool.status}>
      <span class="tool-icon" role="img" aria-label={STATUS_LABEL[props.tool.status]}>
        <Switch>
          <Match when={props.tool.status === "running"}>
            <span class="tool-spinner" />
          </Match>
          <Match when={props.tool.status === "done"}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3.5 8.5l3 3 6-7" />
            </svg>
          </Match>
          <Match when={props.tool.status === "failed"}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4.5 4.5l7 7m0-7l-7 7" />
            </svg>
          </Match>
        </Switch>
      </span>
      <span class="tool-name">{toolLabel(props.tool.name)}</span>
      <span class="tool-summary" title={props.tool.summary}>
        {props.tool.summary}
      </span>
    </div>
  );
}
