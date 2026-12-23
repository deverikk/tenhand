import type { Turn } from "./messages";
import type { ToolCall } from "./ToolCard";

export type TaskStatus = "pending" | "doing" | "done" | "dropped";

export interface Task {
  id: string;
  text: string;
  /** How it reads while Claude does it, such as "Running the tests". */
  doing: string;
  status: TaskStatus;
  isNew: boolean;
}

/** The task list as it stood when a turn ended, or stands now. */
export interface TurnTasks {
  turnId: string;
  tasks: Task[];
  /** The step in this turn that last changed the list. */
  changedBy: string | null;
}

const TASK_TOOLS = new Set(["TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet"]);

/** Steps that only keep the task list, which has a place of its own. */
export const isTaskTool = (name: string) => TASK_TOOLS.has(name);

const STATUS: Record<string, TaskStatus> = {
  pending: "pending",
  in_progress: "doing",
  completed: "done",
  deleted: "dropped",
};

const text = (value: unknown) => (typeof value === "string" ? value : "");

const isOpen = ({ status }: Task) => status === "pending" || status === "doing";

function written(tasks: Task[], todos: unknown[], added: boolean): Task[] {
  const before = [...tasks];
  const next = todos.flatMap((todo): Task[] => {
    const { content, activeForm, status } = (todo ?? {}) as Record<string, unknown>;
    if (!text(content)) return [];
    const known = before.findIndex((task) => task.text === content);
    const [old] = known < 0 ? [] : before.splice(known, 1);
    return [
      {
        id: old?.id ?? text(content),
        text: text(content),
        doing: text(activeForm) || text(content),
        status: STATUS[text(status)] ?? "pending",
        isNew: old ? old.isNew : added,
      },
    ];
  });
  const finished = before.filter(({ status }) => status === "done");
  const dropped = before
    .filter(({ status }) => status !== "done")
    .map((task) => ({ ...task, status: "dropped" as const }));
  return [...finished, ...next, ...dropped];
}

function created(tasks: Task[], tool: ToolCall, added: boolean): Task[] {
  const subject = text(tool.input?.subject);
  if (!subject) return tasks;
  const id = /#(\d+)/.exec(tool.output ?? "")?.[1] ?? tool.id;
  const doing = text(tool.input?.activeForm) || subject;
  return [...tasks, { id, text: subject, doing, status: "pending", isNew: added }];
}

function updated(tasks: Task[], input: Record<string, unknown>): Task[] {
  const changed = tasks.map((task): Task => {
    if (task.id !== text(input.taskId)) return task;
    const subject = text(input.subject) || task.text;
    return {
      ...task,
      text: subject,
      doing: text(input.activeForm) || (subject === task.text ? task.doing : subject),
      status: STATUS[text(input.status)] ?? task.status,
    };
  });
  return [
    ...changed.filter(({ status }) => status !== "dropped"),
    ...changed.filter(({ status }) => status === "dropped"),
  ];
}

/** The list after each turn, from the steps Claude keeps it with. */
export function tasksByTurn(turns: readonly Turn[]): TurnTasks[] {
  let tasks: Task[] = [];
  return turns.map((turn) => {
    tasks = tasks.some(isOpen) ? tasks.filter(({ status }) => status !== "dropped") : [];
    tasks = tasks.map((task) => ({ ...task, isNew: false }));
    let changedBy: string | null = null;
    // Tasks added together to an empty list are the list, not news.
    let added = tasks.length > 0;
    for (const item of turn.items) {
      if (item.kind !== "tool") continue;
      if (!isTaskTool(item.name)) {
        if (tasks.some(({ isNew }) => isNew)) tasks = tasks.map((task) => ({ ...task, isNew: false }));
        added = tasks.length > 0;
        continue;
      }
      if (item.status === "failed" || !item.input) continue;
      if (item.name === "TodoWrite" && Array.isArray(item.input.todos)) tasks = written(tasks, item.input.todos, added);
      else if (item.name === "TaskCreate") tasks = created(tasks, item, added);
      else if (item.name === "TaskUpdate") tasks = updated(tasks, item.input);
      else continue;
      changedBy = item.id;
    }
    return { turnId: turn.id, tasks, changedBy };
  });
}

export interface TaskLine {
  state: "working" | "done" | "stopped";
  tasks: Task[];
  /** The task Claude is on, or the next one when none is marked. */
  current: Task | null;
  /** The current task's place in the list, counted from 1. */
  at: number;
  total: number;
  /** Changes with the list, so putting one away doesn't hide the next. */
  key: string;
}

/** What stands above the message box, or null when there's nothing left to show there. */
export function taskLine(turns: readonly Turn[], history = tasksByTurn(turns)): TaskLine | null {
  const running = turns.at(-1)?.status === "running";
  const all = history.at(-1)?.tasks ?? [];
  const tasks = running ? all : all.filter(({ status }) => status !== "dropped");
  const open = tasks.filter(isOpen);
  if (!tasks.length || (!running && !open.length)) return null;
  const finished = tasks.filter(({ status }) => status === "done").length;
  return {
    state: !open.length ? "done" : running ? "working" : "stopped",
    tasks,
    current: open.find(({ status }) => status === "doing") ?? open[0] ?? null,
    at: open.length ? finished + 1 : finished,
    total: tasks.length,
    key: history.flatMap(({ changedBy }) => changedBy ?? []).at(-1) ?? "",
  };
}

/** The finished list a turn leaves behind in the chat, by turn. */
export function finishedLists(turns: readonly Turn[]): Map<string, Task[]> {
  const lists = new Map<string, Task[]>();
  for (const [index, { turnId, tasks, changedBy }] of tasksByTurn(turns).entries()) {
    const finished = tasks.filter(({ status }) => status === "done");
    if (turns[index].status === "running" || !changedBy || !finished.length || tasks.some(isOpen)) continue;
    lists.set(turnId, finished);
  }
  return lists;
}

export const doneText = (count: number) => `${count} ${count === 1 ? "task" : "tasks"} done`;

const SHOWN_DONE = 3;
const SHORT_LIST = 8;
const SHOWN_OPEN = 4;

/** Which rows of an open list to show: finished ones fold together, and a long rest is cut. */
export function listRows(tasks: readonly Task[], all: boolean): { folded: number; rows: Task[]; more: number } {
  const finished = tasks.filter(({ status }) => status === "done");
  const folded = finished.length > SHOWN_DONE ? finished.length : 0;
  const rows = folded ? tasks.filter(({ status }) => status !== "done") : [...tasks];
  if (all || tasks.length <= SHORT_LIST) return { folded, rows, more: 0 };
  const from = rows.findIndex(isOpen);
  const shown = rows.slice(0, Math.max(from, 0) + SHOWN_OPEN);
  return { folded, rows: shown, more: rows.length - shown.length };
}
