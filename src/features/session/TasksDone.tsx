import { Show } from "solid-js";
import { doneText, type Task } from "./taskList";
import { DoneIcon, TaskRows } from "./TaskRows";
import "./ToolCard.css";

/** The row a finished task list leaves in the chat. */
export function TasksDone(props: { tasks: Task[]; open: boolean; onToggle(): void }) {
  return (
    <div class="tool" classList={{ open: props.open }}>
      <button type="button" class="tool-head" aria-expanded={props.open} onClick={() => props.onToggle()}>
        <span class="tool-icon">
          <DoneIcon />
        </span>
        <span class="tool-name">{doneText(props.tasks.length)}</span>
        <span class="tool-summary" />
        <svg class="tool-chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M6 4l4 4-4 4" />
        </svg>
      </button>
      <Show when={props.open}>
        <TaskRows tasks={props.tasks} whole />
      </Show>
    </div>
  );
}
