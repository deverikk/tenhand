import { createEffect, createSignal, For, Match, on, onMount, Show, Switch } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import { listRows, type Task } from "./taskList";
import "./TaskRows.css";

export const DoneIcon = () => (
  <svg class="task-icon done" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
);

export const EndedIcon = () => (
  <svg class="task-icon" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M4 8h8" />
  </svg>
);

const SPOKEN = { pending: "Not started", doing: "In progress", done: "Done", dropped: "Dropped" };

function Row(props: { task: Task; working: boolean }) {
  const unfinished = () => props.task.status === "doing" && !props.working;
  return (
    <li class="task-row" data-status={unfinished() ? "unfinished" : props.task.status}>
      <span class="task-mark" role="img" aria-label={unfinished() ? "Not finished" : SPOKEN[props.task.status]}>
        <Switch fallback={<EndedIcon />}>
          <Match when={props.task.status === "done"}>
            <DoneIcon />
          </Match>
          <Match when={props.task.status === "pending"}>
            <span class="task-waiting" />
          </Match>
          <Match when={props.task.status === "doing" && props.working}>
            <Spinner />
          </Match>
        </Switch>
      </span>
      <span class="task-text" data-tip-cut data-tip={props.task.text}>
        {props.task.text}
      </span>
      <Show when={props.task.isNew && props.task.status !== "dropped"}>
        <span class="tool-tag">New</span>
      </Show>
      <Show when={unfinished()}>
        <span class="task-note">Not finished</span>
      </Show>
    </li>
  );
}

export function TaskRows(props: { tasks: Task[]; working?: boolean; whole?: boolean; height?: number }) {
  let list!: HTMLUListElement;
  const [all, setAll] = createSignal(false);
  const shown = () => (props.whole ? { folded: 0, rows: props.tasks, more: 0 } : listRows(props.tasks, all()));
  const keepCurrent = () => {
    const row = list.querySelector<HTMLElement>('[data-status="doing"], [data-status="unfinished"]');
    if (!row) return;
    const above = row.offsetTop - list.scrollTop;
    if (above < 0 || above + row.offsetHeight > list.clientHeight) list.scrollTop = row.offsetTop - row.offsetHeight;
  };
  onMount(keepCurrent);
  createEffect(
    on(
      () => props.tasks.find(({ status }) => status === "doing")?.id,
      () => queueMicrotask(keepCurrent),
      { defer: true },
    ),
  );
  return (
    <ul class="task-rows" ref={list} style={{ "max-height": props.height ? `${props.height}px` : undefined }}>
      <Show when={shown().folded}>
        <li class="task-row" data-status="done">
          <span class="task-mark">
            <DoneIcon />
          </span>
          {shown().folded} done
        </li>
      </Show>
      <For each={shown().rows}>{(task) => <Row task={task} working={props.working ?? false} />}</For>
      <Show when={shown().more}>
        <li>
          <button type="button" class="task-more" onClick={() => setAll(true)}>
            <svg class="task-icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 6l4 4 4-4" />
            </svg>
            {shown().more} more
          </button>
        </li>
      </Show>
    </ul>
  );
}
