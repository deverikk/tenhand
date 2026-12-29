import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Index,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
  type JSX,
} from "solid-js";
import { createEntrances } from "../../ui/motion";
import { Spinner } from "../../ui/Spinner";
import { createTicking } from "../../ui/ticking";
import { Counts, openDiff } from "./FilesCard";
import { doneText, SHORT_LIST, listRows, timeSpent, type Task, type TaskLine } from "./taskList";
import { DoneIcon, EndedIcon } from "./TaskRows";
import { activityOf, workOf } from "./taskWork";
import { stopwatch } from "./waits";
import "./TaskCard.css";

const MANY_PIECES = 20;

const seenDoing = new Set<string>();
const checks = createEntrances();

const Chevron = () => (
  <svg class="tasks-chevron" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M6 4l4 4-4 4" />
  </svg>
);

function Ticking(props: { tasks: readonly Task[] }) {
  const now = createTicking();
  return <>{stopwatch(timeSpent(props.tasks, now()) ?? 0)}</>;
}

function Time(props: { tasks: readonly Task[] }) {
  const spent = createMemo(() => timeSpent(props.tasks, Date.now()));
  return (
    <span class="tasks-time">
      <Show when={spent() !== null}>
        <Show when={props.tasks.some(({ startedAt }) => startedAt !== undefined)} fallback={stopwatch(spent()!)}>
          <Ticking tasks={props.tasks} />
        </Show>
      </Show>
    </span>
  );
}

function Bar(props: { tasks: readonly Task[]; fresh(task: Task): boolean }) {
  const counted = () => props.tasks.filter(({ status }) => status !== "dropped");
  const count = (status: Task["status"]) => counted().filter((task) => task.status === status).length;
  return (
    <span class="tasks-bar" aria-hidden="true">
      <Show
        when={counted().length > MANY_PIECES}
        fallback={
          <Index each={counted()}>
            {(task) => <i class={task().status} classList={{ fresh: props.fresh(task()) }} />}
          </Index>
        }
      >
        <For each={["done", "doing", "pending"] as const}>
          {(status) => (
            <Show when={count(status)}>
              <i class={status} style={{ "flex-grow": count(status) }} />
            </Show>
          )}
        </For>
      </Show>
    </span>
  );
}

function Work(props: { task: Task; cwd: string }) {
  const work = createMemo(() => workOf(props.task, props.cwd));
  return (
    <div class="tasks-work">
      <Show when={work().label}>
        <p>{work().label}</p>
      </Show>
      <For each={work().files}>
        {(file) => (
          <button type="button" data-tip-cut data-tip={file.path} onClick={() => openDiff(file.path)}>
            <span class="tasks-file">{file.path}</span>
            <Counts added={file.added} removed={file.removed} />
          </button>
        )}
      </For>
    </div>
  );
}

const SPOKEN = { pending: "Not started", doing: "In progress", done: "Done", dropped: "Dropped" };

interface RowProps {
  task: Task;
  working: boolean;
  fresh: boolean;
  cwd: string;
  open: boolean;
  onToggle(): void;
}

function Row(props: RowProps) {
  const status = () => props.task.status;
  const unfinished = () => status() === "doing" && !props.working;
  const opens = createMemo(() => {
    if (status() !== "doing" && status() !== "done") return false;
    const { label, files } = workOf(props.task, props.cwd);
    return !!label || files.length > 0;
  });
  const activity = createMemo(() => (status() === "doing" && props.working ? activityOf(props.task) : null));
  const inside = (): JSX.Element => (
    <>
      <span class="tasks-mark" role="img" aria-label={unfinished() ? "Not finished" : SPOKEN[status()]}>
        <Switch fallback={<EndedIcon />}>
          <Match when={status() === "done"}>
            <DoneIcon draw={props.fresh} />
          </Match>
          <Match when={status() === "pending"}>
            <span class="task-waiting" />
          </Match>
          <Match when={status() === "doing" && props.working}>
            <Spinner />
          </Match>
        </Switch>
      </span>
      <span class="tasks-name">
        <span class="tasks-cut" data-tip-cut data-tip={props.task.text}>
          {props.task.text}
        </span>
        <Show when={props.task.isNew && status() !== "dropped"}>
          <span class="tool-tag">New</span>
        </Show>
      </span>
      <Time tasks={[props.task]} />
      <Show when={opens()} fallback={<span />}>
        <Chevron />
      </Show>
      <Show when={unfinished()}>
        <span class="tasks-activity">Not finished</span>
      </Show>
      <Show when={activity()}>
        {(now) => (
          <span class="tasks-activity">
            {now().label} <span classList={{ "tasks-code": now().code }}>{now().text}</span>
          </span>
        )}
      </Show>
    </>
  );
  return (
    <li>
      <Show
        when={opens()}
        fallback={
          <div class="tasks-row" data-status={status()}>
            {inside()}
          </div>
        }
      >
        <button
          type="button"
          class="tasks-row"
          data-status={status()}
          aria-expanded={props.open}
          onClick={() => props.onToggle()}
        >
          {inside()}
        </button>
      </Show>
      <Show when={opens() && props.open}>
        <Work task={props.task} cwd={props.cwd} />
      </Show>
    </li>
  );
}

function FoldRow(props: { text: string; done?: readonly Task[]; open?: boolean; onClick(): void }) {
  return (
    <li>
      <button
        type="button"
        class="tasks-row"
        data-status="done"
        aria-expanded={props.open ?? false}
        onClick={() => props.onClick()}
      >
        <span class="tasks-mark">
          <Show when={props.done}>
            <DoneIcon />
          </Show>
        </span>
        <span class="tasks-name">{props.text}</span>
        <Time tasks={props.done ?? []} />
        <Chevron />
      </button>
    </li>
  );
}

export interface TaskCardProps {
  id: string;
  tasks: Task[];
  state: TaskLine["state"] | "finished";
  cwd: string;
  open: boolean;
  onOpen(open: boolean): void;
  isOpen(id: string): boolean;
  onToggle(id: string, open: boolean): void;
  onClear?(): void;
  scroller?(): HTMLElement | undefined;
  onSeen?(seen: boolean): void;
}

export function TaskCard(props: TaskCardProps) {
  const [all, setAll] = createSignal(false);
  const rowId = (task: Task) => `${props.id}/${task.id}`;
  createEffect(() => {
    for (const task of props.tasks)
      if (task.status === "doing" && props.state === "working") seenDoing.add(rowId(task));
  });
  const fresh = (task: Task) =>
    task.status === "done" && seenDoing.has(rowId(task)) && props.state !== "finished" && checks.fresh(rowId(task));

  const done = () => props.tasks.filter(({ status }) => status === "done");
  const counted = () => props.tasks.filter(({ status }) => status !== "dropped").length;
  const current = () =>
    props.tasks.find(({ status }) => status === "doing") ?? props.tasks.find(({ status }) => status === "pending");
  const title = () => {
    if (props.state === "stopped") return `Stopped at ${done().length + 1} of ${counted()}`;
    return current() ? `${done().length} of ${counted()} done` : doneText(done().length);
  };
  const long = () => props.tasks.length > SHORT_LIST;
  const shown = createMemo(() =>
    all() || !long() || props.state === "finished"
      ? { folded: 0, rows: props.tasks, more: 0 }
      : listRows(props.tasks, false),
  );

  let stopWatching = () => {};
  const watch = (el: HTMLElement) => {
    if (!props.onSeen) return;
    onMount(() => {
      // The session header covers the top of the chat, and a sliver at the bottom shows nothing.
      const seen = new IntersectionObserver(([entry]) => props.onSeen!(entry.isIntersecting), {
        root: props.scroller?.() ?? null,
        rootMargin: "-72px 0px -24px",
      });
      seen.observe(el);
      stopWatching = () => seen.disconnect();
    });
  };
  onCleanup(() => {
    stopWatching();
    props.onSeen?.(false);
  });

  return (
    <section class="tasks-card" aria-label="Tasks" ref={watch}>
      <div class="tasks-head" classList={{ shut: !props.open }}>
        <button type="button" class="tasks-fold" aria-expanded={props.open} onClick={() => props.onOpen(!props.open)}>
          <Show when={!current()}>
            <DoneIcon />
          </Show>
          <b>{title()}</b>
          <Show when={current()}>
            <Bar tasks={props.tasks} fresh={fresh} />
          </Show>
          <span class="tasks-now tasks-cut">{props.open ? "" : current()?.text}</span>
          <Time tasks={props.tasks} />
          <Chevron />
        </button>
        <Show when={props.onClear}>
          <button type="button" class="queue-button quiet" onClick={() => props.onClear!()}>
            Clear
          </button>
        </Show>
      </div>
      <Show when={props.open}>
        <ul class="tasks-list">
          <Show when={shown().folded}>
            <FoldRow text={`${shown().folded} done`} done={done()} onClick={() => setAll(true)} />
          </Show>
          <Index each={shown().rows}>
            {(task) => (
              <Row
                task={task()}
                working={props.state === "working"}
                fresh={fresh(task())}
                cwd={props.cwd}
                open={props.isOpen(rowId(task()))}
                onToggle={() => props.onToggle(rowId(task()), !props.isOpen(rowId(task())))}
              />
            )}
          </Index>
          <Show when={shown().more}>
            <FoldRow text={`${shown().more} more`} onClick={() => setAll(true)} />
          </Show>
          <Show when={all() && long() && props.state !== "finished"}>
            <FoldRow text="Show less" open onClick={() => setAll(false)} />
          </Show>
        </ul>
      </Show>
    </section>
  );
}
