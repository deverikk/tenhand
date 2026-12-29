import { describe, expect, it } from "vitest";
import { finishTurn, newTurn, type Turn } from "./messages";
import { finishedLists, listRows, taskLine, tasksByTurn, taskTime, timeSpent, type Task } from "./taskList";
import type { ToolCall } from "./ToolCard";

let made = 0;
const step = (name: string, input: Record<string, unknown> = {}, more: Partial<ToolCall> = {}): ToolCall => ({
  kind: "tool",
  id: `step${++made}`,
  name,
  summary: "",
  status: "done",
  input,
  ...more,
});
const todos = (...list: [string, string][]) =>
  step("TodoWrite", { todos: list.map(([content, status]) => ({ content, status, activeForm: `${content}ing` })) });
const create = (id: number, subject: string) =>
  step("TaskCreate", { subject }, { output: `Task #${id} created successfully: ${subject}` });
const update = (taskId: string, status: string) => step("TaskUpdate", { taskId, status });
const turn = (...items: ToolCall[]): Turn => Object.assign(newTurn("go"), { items });
const ended = (at: Turn, status: "done" | "stopped" | "failed" = "done") => {
  finishTurn(at, status);
  return at;
};
const states = (tasks: Task[]) => tasks.map(({ text, status }) => `${text}:${status}`);
const now = (...turns: Turn[]) => tasksByTurn(turns).at(-1)!.tasks;

describe("tasksByTurn", () => {
  it("follows tasks Claude creates and updates", () => {
    const tasks = now(turn(create(1, "a"), create(2, "b"), update("1", "completed"), update("2", "in_progress")));
    expect(states(tasks)).toEqual(["a:done", "b:doing"]);
    expect(tasks.some(({ isNew }) => isNew)).toBe(false);
  });

  it("shows a task before its number is known", () => {
    expect(states(now(turn(step("TaskCreate", { subject: "a" }, { status: "running" }))))).toEqual(["a:pending"]);
  });

  it("follows a list that is written whole", () => {
    const tasks = now(
      turn(
        todos(["a", "in_progress"], ["b", "pending"], ["c", "pending"]),
        todos(["c", "in_progress"], ["d", "pending"]),
      ),
    );
    expect(states(tasks)).toEqual(["c:doing", "d:pending", "a:dropped", "b:dropped"]);
  });

  it("keeps finished tasks that a rewritten list leaves out", () => {
    expect(states(now(turn(todos(["a", "completed"]), todos(["b", "pending"]))))).toEqual(["a:done", "b:pending"]);
  });

  it("marks an added task as new until the next step", () => {
    const at = turn(create(1, "a"), step("Read"), create(2, "b"));
    expect(now(at).map(({ isNew }) => isNew)).toEqual([false, true]);
    at.items.push(step("Read"));
    expect(now(at).map(({ isNew }) => isNew)).toEqual([false, false]);
  });

  it("puts dropped tasks last and forgets them after the turn", () => {
    const first = turn(create(1, "a"), create(2, "b"), update("1", "deleted"));
    expect(states(now(first))).toEqual(["b:pending", "a:dropped"]);
    expect(states(now(ended(first), turn()))).toEqual(["b:pending"]);
  });

  it("starts over after a list was finished", () => {
    expect(states(now(ended(turn(todos(["a", "completed"]))), turn(create(1, "b"))))).toEqual(["b:pending"]);
  });

  it("ignores steps that failed or are still being written", () => {
    const failed = step("TaskCreate", { subject: "a" }, { status: "failed" });
    expect(now(turn(failed, { ...step("TodoWrite"), input: undefined }))).toEqual([]);
  });
});

describe("what a task took", () => {
  const at = (startedAt: number, tool: ToolCall) => Object.assign(tool, { startedAt });
  const names = ({ work }: Task) => work.map(({ name }) => name);

  it("times a task from when Claude starts it to when it is done", () => {
    const [a, b] = now(
      turn(
        at(1000, create(1, "a")),
        at(1000, create(2, "b")),
        at(2000, update("1", "in_progress")),
        at(9000, update("1", "completed")),
        at(9000, update("2", "in_progress")),
      ),
    );
    expect([taskTime(a, 20_000), taskTime(b, 20_000)]).toEqual([7000, 11_000]);
    expect(timeSpent([a, b], 20_000)).toBe(18_000);
  });

  it("leaves out the time between two messages", () => {
    const first = turn(create(1, "a"), at(1000, update("1", "in_progress")), at(3000, step("Read")));
    Object.assign(ended(first, "stopped"), { endedAt: 5000 });
    const second = Object.assign(turn(), { startedAt: 60_000 });
    expect(taskTime(now(first)[0], 99_000)).toBe(4000);
    expect(taskTime(now(first, second)[0], 61_000)).toBe(5000);
  });

  it("knows no times for a saved session", () => {
    const tasks = now(ended(turn(create(1, "a"), update("1", "in_progress"), update("1", "completed"))));
    expect(taskTime(tasks[0], 5000)).toBeNull();
    expect(timeSpent(tasks, 5000)).toBeNull();
  });

  it("keeps the steps with the task they were for", () => {
    const first = turn(step("Glob"), create(1, "a"), create(2, "b"), update("1", "in_progress"), step("Read"));
    const second = turn(step("Edit"), update("1", "completed"), update("2", "in_progress"), step("Bash"));
    expect(now(ended(first, "stopped"), second).map(names)).toEqual([["Read", "Edit"], ["Bash"]]);
  });

  it("keeps the steps of a list that is written whole", () => {
    const tasks = now(
      turn(
        todos(["a", "in_progress"], ["b", "pending"]),
        step("Edit"),
        todos(["a", "completed"], ["b", "in_progress"]),
        step("Bash"),
      ),
    );
    expect(tasks.map(names)).toEqual([["Edit"], ["Bash"]]);
  });
});

describe("taskLine", () => {
  it("names the current task and its place", () => {
    const line = taskLine([turn(create(1, "a"), create(2, "b"), update("1", "completed"), update("2", "in_progress"))]);
    expect(line).toMatchObject({ state: "working", current: { text: "b" }, at: 2, total: 2 });
  });

  it("names the next task when none is marked", () => {
    expect(taskLine([turn(create(1, "a"))])).toMatchObject({ current: { text: "a" }, at: 1, total: 1 });
  });

  it("counts dropped tasks until the turn ends", () => {
    const at = turn(create(1, "a"), create(2, "b"), update("2", "deleted"));
    expect(taskLine([at])).toMatchObject({ total: 2 });
    expect(taskLine([ended(at)])).toMatchObject({ total: 1 });
  });

  it("stays after a stop, and works again with the next message", () => {
    const at = ended(turn(create(1, "a"), update("1", "in_progress")), "stopped");
    expect(taskLine([at])).toMatchObject({ state: "stopped", at: 1, total: 1 });
    expect(taskLine([at, turn()])).toMatchObject({
      state: "working",
      key: at.items[1].kind === "tool" && at.items[1].id,
    });
  });

  it("leaves with the turn once everything is done", () => {
    const at = turn(create(1, "a"), update("1", "completed"));
    expect(taskLine([at])).toMatchObject({ state: "done", current: null });
    expect(taskLine([ended(at)])).toBeNull();
    expect(taskLine([])).toBeNull();
  });
});

describe("finishedLists", () => {
  it("leaves the list with the turn that finished it", () => {
    const first = ended(turn(create(1, "a"), create(2, "b"), update("1", "completed")));
    const second = ended(turn(update("2", "completed")));
    const third = ended(turn(step("Read")));
    expect([...finishedLists([first, second, third])].map(([id, tasks]) => [id, tasks.length])).toEqual([
      [second.id, 2],
    ]);
  });

  it("waits for the turn to end", () => {
    expect(finishedLists([turn(todos(["a", "completed"]))]).size).toBe(0);
  });
});

describe("listRows", () => {
  const list = (finished: number, open: number): Task[] =>
    Array.from({ length: finished + open }, (_, i) => ({
      id: String(i),
      text: String(i),
      doing: "",
      status: i < finished ? "done" : i === finished ? "doing" : "pending",
      isNew: false,
      work: [],
    }));

  it("folds finished tasks once there are more than three", () => {
    expect(listRows(list(3, 2), false)).toMatchObject({ folded: 0, rows: { length: 5 } });
    expect(listRows(list(4, 2), false)).toMatchObject({ folded: 4, rows: { length: 2 }, more: 0 });
  });

  it("cuts a long list after the current task", () => {
    expect(listRows(list(11, 20), false)).toMatchObject({ folded: 11, rows: { length: 4 }, more: 16 });
    expect(listRows(list(2, 10), false)).toMatchObject({ rows: { length: 6 }, more: 6 });
    expect(listRows(list(11, 20), true)).toMatchObject({ rows: { length: 20 }, more: 0 });
  });
});
