import { createEffect, createMemo, createSignal, Match, on, onCleanup, Show, Switch } from "solid-js";
import { commands } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { backgroundLine, listedTasks } from "./backgroundTasks";
import { BackgroundRows } from "./BackgroundRows";
import { clearedTasks } from "./clearedTasks";
import type { Turn } from "./messages";
import { TerminalIcon } from "./OutputPane";
import { runs } from "./runs";
import { doneText, taskLine } from "./taskList";
import { DoneIcon, EndedIcon, TaskRows } from "./TaskRows";
import "./ProgressLine.css";

const runningText = (count: number) => `${count} ${count === 1 ? "task" : "tasks"} in the background`;

type Opened = "tasks" | "background" | null;

/** What Claude is doing now, and what runs in the background, in one line above the message box. */
export function ProgressLine(props: {
  sessionId: string;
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
  const tasks = () => listedTasks(runs.get(props.sessionId)?.tasks ?? []);
  const background = createMemo(() => backgroundLine(tasks()));
  const [asked, setOpen] = createSignal<Opened>(null);
  const open = (): Opened => {
    if (asked() === "tasks") return list() ? "tasks" : null;
    return asked() && background() ? "background" : null;
  };
  const [height, setHeight] = createSignal(0);
  createEffect(
    on(
      () => props.asking,
      () => setOpen(null),
      { defer: true },
    ),
  );

  const toggle = (which: Exclude<Opened, null>) => {
    setHeight(Math.round((line?.closest(".session")?.clientHeight ?? window.innerHeight) / 3));
    setOpen(open() === which ? null : which);
  };
  const command = commands.register({
    id: "session.current.tasks",
    title: "Open or fold the task list",
    category: "Session",
    keybinding: "Ctrl+T",
    palette: true,
    enabled: () => !!list() || !!background(),
    run: () => toggle(list() ? "tasks" : "background"),
  });
  onCleanup(() => command.dispose());

  const spoken = () => {
    const now = list();
    if (!now || now.state === "stopped") return "";
    return now.current ? `${now.at} of ${now.total}, ${now.current.doing}` : doneText(now.total);
  };

  const fold = () => {
    setOpen(null);
    props.onLeave();
  };

  return (
    <>
      <Show when={list() || background()}>
        <section
          class="progress"
          aria-label="Tasks"
          ref={line}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            fold();
          }}
        >
          <div class="progress-head">
            <Show when={list()}>
              {(now) => (
                <button
                  type="button"
                  class="progress-button"
                  aria-expanded={open() === "tasks"}
                  onClick={() => toggle("tasks")}
                >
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
              )}
            </Show>
            <span class="progress-gap" />
            <Show when={list()?.state === "stopped"}>
              <button
                type="button"
                class="queue-button quiet"
                onClick={() => {
                  clearedTasks.add(list()!.key);
                  fold();
                }}
              >
                Clear
              </button>
            </Show>
            <Show when={background()}>
              {(now) => (
                <button
                  type="button"
                  class="progress-button background"
                  aria-expanded={open() === "background"}
                  aria-label={now().state === "running" ? runningText(now().count) : now().text}
                  onClick={() => toggle("background")}
                >
                  <Show when={now().state === "failed"} fallback={<TerminalIcon />}>
                    <span class="tool-failed" />
                  </Show>
                  <span class="progress-wide">{now().text}</span>
                  <span class="progress-narrow">{now().count}</span>
                </button>
              )}
            </Show>
          </div>
          <Show when={open() === "tasks" && list()}>
            {(now) => <TaskRows tasks={now().tasks} working={now().state === "working"} height={height()} />}
          </Show>
          <Show when={open() === "background"}>
            <BackgroundRows sessionId={props.sessionId} tasks={tasks()} height={height()} />
          </Show>
        </section>
      </Show>
      <span class="queue-spoken" role="status">
        {spoken()}
      </span>
    </>
  );
}
