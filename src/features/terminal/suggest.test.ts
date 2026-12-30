import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SessionPlace } from "../session/feature";

const shell = vi.hoisted(() => ({
  line: "" as string | null,
  used: false,
  state: "running",
  busy: null as string | null,
  open: true,
  full: false,
  viewing: "s1" as string | null,
  page: null as string | null,
  onScreen: false,
}));
const calls = vi.hoisted(() => ({
  invoke: vi.fn(async (_command: string, _args: unknown) => {}),
  openRun: vi.fn(),
  dropTab: vi.fn(),
  add: vi.fn(),
  show: vi.fn(),
  openPane: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: calls.invoke }));
vi.mock("../../core", () => ({
  activePage: { get: () => shell.page },
  executeCommand: async () => shell.viewing,
  workspace: { isOnScreen: () => shell.onScreen, open: calls.openPane },
}));
vi.mock("./busy", () => ({ busy: { check: async () => shell.busy } }));
vi.mock("./readable", () => ({ filledIn: { add: calls.add } }));
vi.mock("./tabStore", () => ({
  terminalTabs: { of: () => ({ tabs: [{ id: "new", shell: "powershell" }] }), show: calls.show },
}));
vi.mock("./terminals", () => ({
  openRun: calls.openRun,
  dropTab: calls.dropTab,
  tabIsOpen: () => shell.open,
}));
vi.mock("./prompt", async (original) => ({
  ...(await original<typeof import("./prompt")>()),
  beforeCursor: () => shell.line,
}));

const { suggestLine } = await import("./suggest");

const place: SessionPlace = { sessionId: "s1", cwd: "C:\\code\\web", branch: null, port: null };
const written = () => calls.invoke.mock.calls.map(([command, args]) => [command, args]);

async function suggest(command = "npm login") {
  const reply = suggestLine(place, "Sign in", command);
  await vi.advanceTimersByTimeAsync(60_000);
  return reply;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", { activeElement: null });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("HTMLElement", class {});
  Object.assign(shell, {
    line: "PS C:\\code\\web> ",
    used: false,
    state: "running",
    busy: null,
    open: true,
    full: false,
    viewing: "s1",
    page: null,
    onScreen: false,
  });
  calls.openRun.mockImplementation(() =>
    shell.full
      ? null
      : {
          id: "new",
          sessionId: "s1",
          begin: () => {},
          state: () => ({ kind: shell.state }),
          used: () => shell.used,
          term: { buffer: { active: { baseY: 0, cursorY: 0 } } },
        },
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("types exactly the line into a new tab, without Enter or escape codes", async () => {
  expect(await suggest("npm login\r\n")).toHaveProperty("text");
  expect(calls.openRun).toHaveBeenCalledExactlyOnceWith(place, "Sign in", null, true);
  expect(written()).toEqual([["write_terminal", { id: "new", data: "npm login" }]]);
  expect(calls.add).toHaveBeenCalledWith("new");
});

it("opens nothing for a line that could run or hide something", async () => {
  for (const bad of ["a\rb", "a\nb", "a\tb", "a\x1b[13~", "a\x03b", "a\u202eb", "a\u200bb", "x".repeat(2001), ""]) {
    expect(await suggest(bad), JSON.stringify(bad)).toHaveProperty("error");
  }
  expect(calls.openRun).not.toHaveBeenCalled();
  expect(calls.invoke).not.toHaveBeenCalled();
});

it("waits for the prompt before it types", async () => {
  shell.line = "Loading personal profile...";
  const reply = suggestLine(place, "Sign in", "npm login");
  await vi.advanceTimersByTimeAsync(5_000);
  expect(calls.invoke).not.toHaveBeenCalled();
  shell.line = "PS C:\\code\\web> ";
  await vi.advanceTimersByTimeAsync(2_000);
  expect(await reply).toHaveProperty("text");
});

it("types nothing where the user types, a password is asked, a program runs or no prompt comes", async () => {
  const states: Partial<typeof shell>[] = [
    { used: true },
    { line: "Password: " },
    { line: null },
    { busy: "node.exe" },
    { state: "exited" },
    { open: false },
  ];
  const usual = { ...shell };
  for (const state of states) {
    Object.assign(shell, usual, state);
    expect(await suggest(), JSON.stringify(state)).toHaveProperty("error");
  }
  expect(calls.invoke).not.toHaveBeenCalled();
});

it("closes a tab it couldn't use, but not one the user took", async () => {
  shell.line = "Password: ";
  await suggest();
  expect(calls.dropTab).toHaveBeenCalledOnce();
  shell.used = true;
  await suggest();
  expect(calls.dropTab).toHaveBeenCalledOnce();
});

it("opens the pane only when that covers nothing and the session is on screen", async () => {
  await suggest();
  expect(calls.openPane).toHaveBeenCalledOnce();
  for (const state of [{ onScreen: true }, { page: "board" }, { viewing: "s2" }]) {
    Object.assign(shell, { onScreen: false, page: null, viewing: "s1" }, state);
    await suggest();
  }
  expect(calls.openPane).toHaveBeenCalledOnce();
  expect(calls.show).toHaveBeenCalledOnce();
});

it("says so when no more tabs fit", async () => {
  shell.full = true;
  expect(await suggest()).toHaveProperty("error");
});
