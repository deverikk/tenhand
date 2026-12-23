import { createEffect, createMemo, createSignal, Match, on, onCleanup, Show, Switch } from "solid-js";
import { commands } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { clearedTasks } from "./clearedTasks";
import type { Turn } from "./messages";
import { doneText, taskLine } from "./taskList";
import { DoneIcon, EndedIcon, TaskRows } from "./TaskRows";
import "./ProgressLine.css";

/** What Claude is doing now, in one line above the message box. */
export function ProgressLine(props: {
  turns: Turn[];
  /** A permission prompt or question is open above it. */
  asking: boolean;
  onLeave(): void;
}) {
  let line: HTMLElement | undefined;
  const list = createMemo(() => {
    const found = taskLine(props.turns);
    return found && !(found.state === "stopped" && clearedTasks.has(found.key)) ? found : null;
  });
  const [open, setOpen] = createSignal(false);
  const [height, setHeight] = createSignal(0);
  createEffect(
    on(
      () => props.asking,
      () => setOpen(false),
      { defer: true },
    ),
  );

  const toggle = () => {
    setHeight(Math.round((line?.closest(".session")?.clientHeight ?? window.innerHeight) / 3));
    setOpen((now) => !now);
  };
  const command = commands.register({
    id: "session.current.tasks",
    title: "Open or fold the task list",
    category: "Session",
    keybinding: "Ctrl+T",
    palette: true,
    enabled: () => !!list(),
    run: toggle,
  });
  onCleanup(() => command.dispose());

  const spoken = () => {
    const now = list();
    if (!now || now.state === "stopped") return "";
    return now.current ? `${now.at} of ${now.total}, ${now.current.doing}` : doneText(now.total);
  };

  return (
    <>
      <Show when={list()}>
        {(now) => (
          <section
            class="progress"
            aria-label="Tasks"
            ref={line}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              props.onLeave();
            }}
          >
            <div class="progress-head">
              <button type="button" class="progress-button" aria-expanded={open()} onClick={toggle}>
                <Switch>
                  <Match when={now().state === "working"}>
                    <Spinner />
                    <span class="progress-now">{now().current?.text}</span>
                    <span class="progress-count">
                      {now().at} of {now().total}
                    </span>
                  </Match>
                  <Match when={now().state === "done"}>
                    <DoneIcon />
                    <span class="progress-now">{doneText(now().total)}</span>
                  </Match>
                  <Match when={now().state === "stopped"}>
                    <EndedIcon />
                    <span class="progress-now">
                      Stopped at {now().at} of {now().total}
                    </span>
                  </Match>
                </Switch>
              </button>
              <span class="progress-gap" />
              <Show when={now().state === "stopped"}>
                <button
                  type="button"
                  class="queue-button quiet"
                  onClick={() => {
                    clearedTasks.add(now().key);
                    setOpen(false);
                    props.onLeave();
                  }}
                >
                  Clear
                </button>
              </Show>
            </div>
            <Show when={open()}>
              <TaskRows tasks={now().tasks} working={now().state === "working"} height={height()} />
            </Show>
          </section>
        )}
      </Show>
      <span class="queue-spoken" role="status">
        {spoken()}
      </span>
    </>
  );
}
