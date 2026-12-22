import { createEffect, Match, Show, Switch } from "solid-js";
import { createEntrances } from "../../ui/motion";
import { Spinner } from "../../ui/Spinner";
import { highlight } from "./highlight";
import { executeCommand } from "../../core";
import { readDenial } from "../../../sidecar/src/denial.ts";
import { SHOW_ARTIFACT, shownArtifact, toolLabel } from "./tools";
import type { EditPatch } from "./turnFiles";
import "./ToolCard.css";

export type ToolStatus = "running" | "done" | "failed" | "stopped";

export interface ToolCall {
  kind: "tool";
  id: string;
  name: string;
  summary: string;
  status: ToolStatus;
  input?: Record<string, unknown>;
  output?: string;
  patch?: EditPatch;
}

const STATUS_LABEL: Record<ToolStatus, string> = {
  running: "Running",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
};

const seenRunning = new Set<string>();
const checks = createEntrances();

// The check draws itself only for a tool seen running, not for history loading in.
function StatusIcon(props: { id: string; status: ToolStatus }) {
  createEffect(() => {
    if (props.status === "running") seenRunning.add(props.id);
  });
  return (
    <span class="tool-icon" role="img" aria-label={STATUS_LABEL[props.status]}>
      <Switch>
        <Match when={props.status === "running"}>
          <Spinner />
        </Match>
        <Match when={props.status === "done"}>
          <svg
            viewBox="0 0 16 16"
            classList={{ draw: seenRunning.has(props.id) && checks.fresh(props.id) }}
            aria-hidden="true"
          >
            <path d="M3.5 8.5l3 3 6-7" pathLength="1" />
          </svg>
        </Match>
        <Match when={props.status === "failed"}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4.5 4.5l7 7m0-7l-7 7" />
          </svg>
        </Match>
        <Match when={props.status === "stopped"}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 8h8" />
          </svg>
        </Match>
      </Switch>
    </span>
  );
}

function ToolDetails(props: { tool: ToolCall }) {
  const input = () => JSON.stringify(props.tool.input ?? {}, null, 2);
  const inputHtml = () => highlight(input(), "json");

  return (
    <div class="tool-body">
      <div class="tool-section">
        <p class="tool-label">Input</p>
        <pre class="tool-pre">
          <Show when={inputHtml()} fallback={<code>{input()}</code>}>
            {(html) => <code innerHTML={html()} />}
          </Show>
        </pre>
      </div>
      <Show when={!readDenial(props.tool.output)}>
        <div class="tool-section">
          <p class="tool-label">{props.tool.status === "failed" ? "Error" : "Output"}</p>
          <Show
            when={props.tool.output}
            fallback={<p class="tool-empty">{props.tool.status === "running" ? "Waiting for output…" : "No output"}</p>}
          >
            {(output) => (
              <pre class="tool-pre" classList={{ error: props.tool.status === "failed" }}>
                <code>{output()}</code>
              </pre>
            )}
          </Show>
        </div>
      </Show>
    </div>
  );
}

export function ToolCard(props: { tool: ToolCall; open: boolean; onToggle(): void }) {
  // A shown artifact's card brings its pane forward instead of expanding.
  const showsArtifact = () => props.tool.name === SHOW_ARTIFACT && props.tool.status === "done";
  const denial = () => (props.tool.status === "failed" ? readDenial(props.tool.output) : null);
  const click = () => {
    if (!showsArtifact()) return props.onToggle();
    const name = shownArtifact(props.tool.input, props.tool.output);
    void executeCommand("artifacts.show", { name }).catch((error) => console.error("[artifacts]", error));
  };
  return (
    <div
      class="tool"
      classList={{ open: props.open && !showsArtifact() }}
      data-status={denial() ? "denied" : props.tool.status}
    >
      <button
        type="button"
        class="tool-head"
        aria-expanded={showsArtifact() ? undefined : props.open}
        data-tip={showsArtifact() ? "Show in the Artifacts pane" : undefined}
        onClick={click}
      >
        <StatusIcon id={props.tool.id} status={props.tool.status} />
        <span class="tool-name">{toolLabel(props.tool.name)}</span>
        <span class="tool-summary" data-tip-cut data-tip={props.tool.summary}>
          {props.tool.summary}
        </span>
        <Show when={denial()}>
          <span class="tool-denied">Denied</span>
        </Show>
        <Show when={props.tool.status === "stopped"}>
          <span class="tool-denied">Stopped</span>
        </Show>
        <svg class="tool-chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M6 4l4 4-4 4" />
        </svg>
      </button>
      <Show when={denial()?.reason}>{(reason) => <p class="tool-reason">“{reason()}”</p>}</Show>
      <Show when={props.open && !showsArtifact()}>
        <ToolDetails tool={props.tool} />
      </Show>
    </div>
  );
}
