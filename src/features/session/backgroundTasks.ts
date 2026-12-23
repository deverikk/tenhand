import type { SDKMessage } from "./protocol";
import { tookText } from "./toolFacts";
import { duration } from "./waits";

export interface BackgroundTask {
  id: string;
  command: string;
  startedAt: number;
  status: "running" | "done" | "failed" | "stopped";
  /** Claude goes on while it runs; until then it is a step like any other. */
  background: boolean;
  ms?: number;
  exitCode?: number;
  /** When you asked for it to be stopped. */
  stopping?: number;
  /** Off the list: its output was read, or you removed it. */
  away?: boolean;
}

type SystemMessage = Extract<SDKMessage, { type: "system" }>;

const isCommand = (type: string | undefined) => /bash|monitor/i.test(type ?? "");

const ENDED = { completed: "done", failed: "failed", stopped: "stopped", killed: "stopped" } as const;

function end(task: BackgroundTask, status: keyof typeof ENDED, more: Partial<BackgroundTask> = {}): BackgroundTask {
  return {
    ...task,
    status: task.stopping === undefined ? ENDED[status] : "stopped",
    ms: task.ms ?? Date.now() - task.startedAt,
    ...more,
  };
}

export function applyToTasks(
  tasks: BackgroundTask[],
  message: SystemMessage,
  commandOf: (toolId: string | undefined) => string | undefined,
): BackgroundTask[] {
  const change = (id: string, edit: (task: BackgroundTask) => BackgroundTask) =>
    tasks.map((task) => (task.id === id ? edit(task) : task));

  switch (message.subtype) {
    case "task_started": {
      if (!isCommand(message.task_type) || message.ambient || message.skip_transcript) return tasks;
      const task: BackgroundTask = {
        id: message.task_id,
        command: commandOf(message.tool_use_id) ?? message.description,
        startedAt: Date.now(),
        status: "running",
        background: message.is_backgrounded ?? false,
      };
      return [...tasks.filter(({ id }) => id !== task.id), task];
    }
    case "background_tasks_changed": {
      const live = new Map(message.tasks.map((task) => [task.task_id, task]));
      const known = tasks.map((task) => (live.has(task.id) && !task.background ? { ...task, background: true } : task));
      const added = message.tasks
        .filter((task) => isCommand(task.task_type) && !task.ambient && !tasks.some(({ id }) => id === task.task_id))
        .map((task): BackgroundTask => ({
          id: task.task_id,
          command: task.description,
          startedAt: Date.now(),
          status: "running",
          background: true,
        }));
      return [...known, ...added];
    }
    case "task_updated": {
      const { status, is_backgrounded } = message.patch;
      const moved =
        is_backgrounded === undefined
          ? tasks
          : change(message.task_id, (task) => ({ ...task, background: is_backgrounded }));
      if (!status || !(status in ENDED)) return moved;
      return moved.flatMap((task) => {
        if (task.id !== message.task_id) return [task];
        return task.background ? [end(task, status as keyof typeof ENDED)] : [];
      });
    }
    case "task_notification": {
      const code = /exit code (\d+)/.exec(message.summary)?.[1];
      return change(message.task_id, (task) =>
        end(task, message.status, {
          background: true,
          ...(message.duration_ms !== undefined && { ms: message.duration_ms }),
          ...(code !== undefined && { exitCode: Number(code) }),
        }),
      );
    }
    default:
      return tasks;
  }
}

/** Commands end with the Claude Code that started them. Nobody needs to hear about those. */
export function endTasks(tasks: BackgroundTask[]) {
  for (const task of tasks) if (task.status === "running") Object.assign(task, { status: "stopped", away: true });
}

export const listedTasks = (tasks: readonly BackgroundTask[]) => tasks.filter((task) => task.background && !task.away);

export interface BackgroundLine {
  state: "running" | "failed" | "ended";
  text: string;
  /** For when there is no room. */
  count: number;
}

const counted = (count: number) => `${count} background ${count === 1 ? "task" : "tasks"}`;

export function backgroundLine(tasks: readonly BackgroundTask[]): BackgroundLine | null {
  const listed = listedTasks(tasks);
  const failed = listed.filter(({ status }) => status === "failed").length;
  if (failed) return { state: "failed", text: `${counted(failed)} failed`, count: failed };
  const running = listed.filter(({ status }) => status === "running").length;
  if (running) return { state: "running", text: `${running} in the background`, count: running };
  return listed.length ? { state: "ended", text: `${counted(listed.length)} ended`, count: listed.length } : null;
}

const STOP_PATIENCE = 5000;

/** What to say in place of the last line of output, when there is something to say. */
export function taskNote(task: BackgroundTask, now: number): string {
  if (task.status === "running") {
    if (task.stopping === undefined) return "";
    return now - task.stopping < STOP_PATIENCE ? "Stopping…" : "Not stopping";
  }
  if (task.status === "stopped") return task.stopping === undefined ? "Stopped" : "Stopped by you";
  if (task.status === "failed") {
    return task.exitCode === undefined ? "Ended by itself" : `Ended by itself · exit code ${task.exitCode}`;
  }
  return task.ms === undefined ? "Finished" : `Finished in ${tookText(task.ms)}`;
}

export const canStopTask = (task: BackgroundTask, now: number) =>
  task.status === "running" && (task.stopping === undefined || now - task.stopping >= STOP_PATIENCE);

export const runningFor = (task: BackgroundTask, now: number) => duration(now - task.startedAt);
