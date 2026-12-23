import { For, Match, Show, Switch } from "solid-js";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { createTicking } from "../../ui/ticking";
import { canStopTask, runningFor, taskNote, type BackgroundTask } from "./backgroundTasks";
import { runs } from "./runs";
import { followOutput } from "./taskOutputs";
import { DoneIcon, EndedIcon } from "./TaskRows";
import { plainText, terminalLines } from "./terminalText";

const LAST_LINE_BYTES = 4096;

const run = (command: string, args: unknown) =>
  void executeCommand(command, args).catch((error) => console.error(`[session] ${command} failed`, error));

export const showTaskOutput = (task: BackgroundTask) =>
  run("session.showOutput", { title: task.command, text: "", task: task.id });

export const stopTask = (sessionId: string, task: BackgroundTask) =>
  run("session.stopTask", { sessionId, taskId: task.id });

function LastLine(props: { sessionId: string; task: BackgroundTask }) {
  const output = followOutput(props.sessionId, props.task.id, LAST_LINE_BYTES, () => props.task.status === "running");
  return <>{plainText(terminalLines(output()?.text ?? "").at(-1) ?? "").trim()}</>;
}

function Row(props: { sessionId: string; task: BackgroundTask }) {
  const now = createTicking();
  const note = () => taskNote(props.task, now());
  return (
    <li
      class="background-row"
      data-status={props.task.status}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.target !== e.currentTarget) return;
        e.preventDefault();
        showTaskOutput(props.task);
      }}
    >
      <span class="task-mark">
        <Switch fallback={<EndedIcon />}>
          <Match when={props.task.status === "running"}>
            <Spinner />
          </Match>
          <Match when={props.task.status === "done"}>
            <DoneIcon />
          </Match>
          <Match when={props.task.status === "failed"}>
            <span class="tool-failed" />
          </Match>
        </Switch>
      </span>
      <span class="background-command" data-tip-cut data-tip={props.task.command}>
        {props.task.command}
      </span>
      <span class="background-last">
        <Show when={note()} fallback={<LastLine sessionId={props.sessionId} task={props.task} />}>
          {note()}
        </Show>
      </span>
      <Show when={props.task.status === "running"}>
        <span class="background-time">{runningFor(props.task, now())}</span>
      </Show>
      <button type="button" class="queue-button quiet" onClick={() => showTaskOutput(props.task)}>
        Output
      </button>
      <Show
        when={props.task.status === "running"}
        fallback={
          <button
            type="button"
            class="background-remove"
            aria-label="Remove from the list"
            data-tip="Remove from the list"
            onClick={() => runs.putAwayTask(props.sessionId, props.task.id)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4.5 4.5l7 7m0-7l-7 7" />
            </svg>
          </button>
        }
      >
        <button
          type="button"
          class="queue-button quiet"
          disabled={!canStopTask(props.task, now())}
          onClick={() => stopTask(props.sessionId, props.task)}
        >
          Stop
        </button>
      </Show>
    </li>
  );
}

export function BackgroundRows(props: { sessionId: string; tasks: BackgroundTask[]; height: number }) {
  let list!: HTMLUListElement;
  return (
    <ul
      class="background-rows"
      ref={list}
      style={{ "max-height": `${props.height}px` }}
      onKeyDown={(e) => {
        const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (!by) return;
        e.preventDefault();
        const rows = [...list.children] as HTMLElement[];
        const at = rows.findIndex((row) => row.contains(document.activeElement));
        rows[(at + by + rows.length) % rows.length]?.focus();
      }}
    >
      <For each={props.tasks.map(({ id }) => id)}>
        {(id) => (
          <Show when={props.tasks.find((task) => task.id === id)}>
            {(task) => <Row sessionId={props.sessionId} task={task()} />}
          </Show>
        )}
      </For>
    </ul>
  );
}
