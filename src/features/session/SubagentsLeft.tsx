import { createMemo, Show, type JSX } from "solid-js";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { listedTasks } from "./backgroundTasks";
import { runs } from "./runs";
import { requestsOf } from "./SubagentCard";
import { requestOf, subagentCount, subagentsIn, workingIn } from "./subagents";
import type { ToolCall } from "./ToolCard";
import "./LinkCard.css";
import "./SubagentCard.css";

const show = (tool: ToolCall) =>
  void executeCommand("session.showSubagent", { toolId: tool.id }).catch((error) =>
    console.error("[session] could not show a subagent", error),
  );

/** What goes on after Claude has answered. */
export function SubagentsLeft(props: { sessionId: string; fallback: JSX.Element }) {
  const turns = () => runs.get(props.sessionId)?.turns ?? [];
  const working = createMemo(() => workingIn(turns()));
  /** The line above the message box already says so. */
  const onlyCommands = () =>
    listedTasks(runs.get(props.sessionId)?.tasks ?? []).some(({ status }) => status === "running");
  const finished = () => subagentsIn(turns().slice(-1)).filter(({ agent }) => agent?.background).length;
  return (
    <Show
      when={working()[0]}
      fallback={
        <Show when={finished()} fallback={onlyCommands() ? null : props.fallback}>
          <p class="subagent-still" role="status">
            {subagentCount(finished())} finished
          </p>
        </Show>
      }
    >
      {(first) => (
        <div class="subagent-still">
          <Spinner />
          <span role="status">{subagentCount(working().length)} still working</span>
          <span class="tool-gap" />
          <button type="button" class="link-card-button quiet" onClick={() => show(first())}>
            Show
          </button>
        </div>
      )}
    </Show>
  );
}

/** How many are at work, in the session's header. */
export function SubagentsChip(props: { sessionId: string }) {
  const working = createMemo(() => workingIn(runs.get(props.sessionId)?.turns ?? []));
  const asking = createMemo(() => working().filter((tool) => requestOf(tool, requestsOf(props.sessionId))));
  const needs = () => (asking().length ? ` · ${asking().length} ${asking().length === 1 ? "needs" : "need"} you` : "");
  const label = () => `${subagentCount(working().length)}${needs()}`;
  return (
    <Show when={asking()[0] ?? working()[0]}>
      {(first) => (
        <button
          type="button"
          class="header-chip subagents-chip"
          aria-label={label()}
          data-tip={label()}
          onClick={() => show(first())}
        >
          <Show when={asking().length} fallback={<Spinner />}>
            <span class="subagent-asks" />
          </Show>
          <b>
            {working().length}
            <span class="subagents-word">{label().replace(/^\S+/, "")}</span>
          </b>
        </button>
      )}
    </Show>
  );
}
