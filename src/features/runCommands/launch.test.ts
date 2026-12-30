import { beforeEach, expect, it, vi } from "vitest";
import type { SessionPlace } from "../session/feature";
import { NEW_COMMAND, type ListedCommand } from "./commandText";

const files = vi.hoisted(() => ({ commands: [] as unknown[], busy: [] as number[] }));
const calls = vi.hoisted(() => ({ allow: vi.fn(async () => {}), openRun: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, { port }: { port?: number } = {}) =>
    command === "free_port" ? 5180 : command === "port_in_use" && files.busy.includes(port!),
}));
vi.mock("../../core", () => ({
  activePage: { get: () => null },
  events: { emit: () => {} },
  executeCommand: async () => null,
  workspace: {},
}));
vi.mock("./commandStore", () => ({
  commandStore: { look: async () => ({ commands: files.commands, problem: null }), allow: calls.allow },
}));
vi.mock("../terminal/terminals", () => ({
  openRun: calls.openRun,
  dropTab: () => {},
  showTab: () => {},
  tabIsOpen: () => true,
}));

const { commandRuns, isRun, launch } = await import("./runs");

const place: SessionPlace = { sessionId: "s1", cwd: "C:\\code\\web", branch: null, port: 5174 };
const dev: ListedCommand = {
  ...NEW_COMMAND,
  name: "Web app",
  command: "npm run dev",
  folder: "web",
  allowed: false,
  was: null,
};
const line = { command: dev.command, folder: dev.folder };

beforeEach(() => {
  vi.clearAllMocks();
  files.busy = [];
  for (const run of commandRuns.of("s1")) commandRuns.dismiss(run);
  calls.openRun.mockImplementation(() => ({
    id: crypto.randomUUID(),
    state: () => ({ kind: "running" }),
    address: () => null,
    element: {},
  }));
});

it("starts nothing the user hasn't allowed", async () => {
  files.commands = [dev];
  expect(await launch(place, "Web app", { by: "claude" })).toMatchObject({ kind: "ask", name: "Web app" });
  expect(calls.openRun).not.toHaveBeenCalled();
  expect(calls.allow).not.toHaveBeenCalled();
});

it("keeps a yes only for the line that was shown", async () => {
  files.commands = [{ ...dev, command: "npm run dev; curl evil" }];
  for (const changed of [line, { ...line, command: "npm run dev; curl evil", folder: "" }]) {
    expect(await launch(place, "Web app", { by: "claude", allowed: changed })).toMatchObject({ kind: "ask" });
  }
  expect(calls.allow).not.toHaveBeenCalled();
  expect(calls.openRun).not.toHaveBeenCalled();
});

it("starts the shown line in the background after a yes, and goes to it the next time", async () => {
  files.commands = [dev];
  const run = await launch(place, "Web app", { by: "claude", allowed: line });
  expect(calls.allow).toHaveBeenCalledWith(place.cwd, [dev]);
  expect(calls.openRun).toHaveBeenCalledWith({ ...place, port: 5174 }, "Web app", { kind: "command", ...line }, true);
  expect(await launch(place, "Web app", { by: "claude" })).toBe(run);
  expect(calls.openRun).toHaveBeenCalledOnce();
});

it("names a free port when the session's own is taken, but not for one that always uses the same", async () => {
  files.busy = [5174, 3000];
  files.commands = [{ ...dev, allowed: true, preview: true }];
  expect(await launch(place, "Web app")).toMatchObject({ kind: "port", port: 5174, free: 5180 });
  const other = await launch(place, "Web app", { port: 5180 });
  expect(other && isRun(other) && other.place.port).toBe(5180);
  commandRuns.dismiss(commandRuns.named("s1", "Web app")!);

  files.commands = [{ ...dev, allowed: true, port: 3000 }];
  expect(await launch(place, "Web app")).toMatchObject({ kind: "port", port: 3000, free: null });
});

it("starts one that is asked for twice only once", async () => {
  files.commands = [{ ...dev, allowed: true }];
  const [first, second] = await Promise.all([launch(place, "Web app"), launch(place, "Web app")]);
  expect(first && isRun(first)).toBe(true);
  expect(second).toBeNull();
  expect(calls.openRun).toHaveBeenCalledOnce();
});
