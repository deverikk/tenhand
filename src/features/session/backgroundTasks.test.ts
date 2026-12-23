import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyToTasks,
  backgroundLine,
  canStopTask,
  endTasks,
  listedTasks,
  taskNote,
  type BackgroundTask,
} from "./backgroundTasks";

const commands: Record<string, string> = { t1: "npm run dev", t2: "npm test" };
const play = (tasks: BackgroundTask[], ...messages: object[]) =>
  messages.reduce<BackgroundTask[]>(
    (now, message) =>
      applyToTasks(
        now,
        { type: "system", ...message } as Parameters<typeof applyToTasks>[1],
        (id) => commands[id ?? ""],
      ),
    tasks,
  );
const started = (id: string, more: object = {}) => ({
  subtype: "task_started",
  task_id: id,
  tool_use_id: id.replace("b", "t"),
  task_type: "local_bash",
  description: "Start it",
  is_backgrounded: true,
  ...more,
});
const ended = (id: string, status: string, summary = "", more: object = {}) => ({
  subtype: "task_notification",
  task_id: id,
  status,
  summary,
  output_file: "x",
  ...more,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => void vi.useRealTimers());

describe("commands in the background", () => {
  it("lists them by the command that was run", () => {
    const tasks = play([], started("b1"), started("b2"), started("b3"));
    expect(listedTasks(tasks).map(({ command }) => command)).toEqual(["npm run dev", "npm test", "Start it"]);
    expect(backgroundLine(tasks)).toMatchObject({ state: "running", text: "3 in the background", count: 3 });
  });

  it("leaves out subagents, housekeeping and commands Claude waits for", () => {
    const tasks = play(
      [],
      started("a1", { task_type: "local_agent" }),
      started("b1", { ambient: true }),
      started("b2", { is_backgrounded: false }),
    );
    expect(listedTasks(tasks)).toEqual([]);
    expect(backgroundLine(tasks)).toBeNull();
    const moved = play(tasks, { subtype: "task_updated", task_id: "b2", patch: { is_backgrounded: true } });
    expect(listedTasks(moved)).toHaveLength(1);
    expect(play(tasks, { subtype: "task_updated", task_id: "b2", patch: { status: "completed" } })).toEqual([]);
  });

  it("goes by the list of live tasks when a start was missed", () => {
    const tasks = play([], {
      subtype: "background_tasks_changed",
      tasks: [
        { task_id: "b1", task_type: "local_bash", description: "Serve the docs" },
        { task_id: "a1", task_type: "local_agent", description: "Look" },
      ],
    });
    expect(tasks).toMatchObject([{ id: "b1", command: "Serve the docs", background: true, status: "running" }]);
  });
});

describe("how one ended", () => {
  it("keeps the ones nobody has looked at", () => {
    const tasks = play(
      [],
      started("b1"),
      started("b2"),
      ended("b1", "failed", 'Background command "Start it" failed with exit code 1'),
      ended("b2", "completed", 'Background command "Test" completed (exit code 0)', { duration_ms: 48_000 }),
    );
    expect(tasks.map((task) => taskNote(task, 0))).toEqual(["Ended by itself · exit code 1", "Finished in 48 s"]);
    expect(backgroundLine(tasks)).toMatchObject({ state: "failed", text: "1 background task failed" });
    tasks[0].away = true;
    expect(backgroundLine(tasks)).toMatchObject({ state: "ended", text: "1 background task ended" });
    tasks[1].away = true;
    expect(backgroundLine(tasks)).toBeNull();
  });

  it("follows a stop, and lets you try again when nothing happens", () => {
    const [task] = play([], started("b1"));
    expect(canStopTask(task, 0)).toBe(true);
    task.stopping = 1000;
    expect(taskNote(task, 2000)).toBe("Stopping…");
    expect(canStopTask(task, 2000)).toBe(false);
    expect(taskNote(task, 6000)).toBe("Not stopping");
    expect(canStopTask(task, 6000)).toBe(true);
    expect(taskNote(play([task], ended("b1", "failed"))[0], 7000)).toBe("Stopped by you");
  });

  it("drops what ends with the session", () => {
    const tasks = play([], started("b1"), started("b2"), ended("b2", "failed"));
    endTasks(tasks);
    expect(listedTasks(tasks).map(({ id }) => id)).toEqual(["b2"]);
  });
});
