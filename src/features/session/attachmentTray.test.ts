import { invoke } from "@tauri-apps/api/core";
import { createRoot } from "solid-js";
import { beforeEach, expect, it, vi } from "vitest";
import type { Added } from "./attachments";
import { preparePicture } from "./preparePicture";
import { createTray, relocate } from "./attachmentTray";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./preparePicture", () => ({
  preparePicture: vi.fn(async (name: string, content: Blob) => ({ name, content, width: 2, height: 1 })),
}));

const place = { cwd: "C:\\work", project: "C:\\work" };
let answers: Record<string, Added["outcome"]>;
let folders: string[];
const calls = (command: string) => vi.mocked(invoke).mock.calls.filter(([name]) => name === command);
const tick = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  answers = {};
  folders = [];
  vi.mocked(invoke)
    .mockReset()
    .mockImplementation(async (command, args) => {
      if (command === "save_attachment") return "C:\\kept\\Pasted text.txt";
      if (command !== "add_attachment") return undefined;
      const { path } = args as { path: string };
      return { outcome: answers[path] ?? "file", name: path, path: `kept-${path}`, size: 10, pages: null };
    });
});

const setup = () =>
  createRoot(() => createTray({ sessionId: "a", place: () => place, onFolder: (path) => folders.push(path) }));

it("keeps what can go and says why the rest can't", async () => {
  answers = { "b.zip": "unreadable", src: "folder", "main.ts": "project", "kept-main.ts": "project" };
  const tray = setup();
  tray.addPaths(["a.txt", "b.zip", "src", "main.ts"]);
  expect(tray.filled()).toBe(true);
  expect(await tray.settle()).toBe(true);
  expect(folders).toEqual(["kept-src"]);
  expect(tray.failed()).toBe(1);
  expect(tray.release().map(({ kind, name }) => [kind, name])).toEqual([
    ["file", "a.txt"],
    ["project", "main.ts"],
  ]);
  expect(tray.items()).toEqual([]);
});

it("deletes the copy of a file removed before it was ready", async () => {
  const tray = setup();
  tray.addPaths(["a.txt"]);
  const [{ id }] = tray.items();
  tray.remove(id);
  await tick();
  expect(calls("remove_attachment")).toHaveLength(1);
  expect(tray.filled()).toBe(false);
});

it("takes 20 pictures at most, also when they come at once", async () => {
  const tray = setup();
  const content = new Blob(["x"]);
  for (let index = 0; index < 21; index++) tray.addPicture(`${index}.png`, content);
  await tray.settle();
  expect(preparePicture).toHaveBeenCalledTimes(20);
  expect(tray.ready()).toHaveLength(20);
  expect(tray.items().at(-1)).toMatchObject({ state: "failed", name: "20.png" });
});

it("saves a changed paste before it goes, and drops an emptied one", async () => {
  const tray = setup();
  const kept = tray.addText("one\ntwo");
  const emptied = tray.addText("three");
  await tick();
  tray.editText(kept, "one\ntwo\nthree");
  tray.editText(emptied, "");
  await tray.settle();
  expect(calls("save_attachment")).toHaveLength(3);
  expect(tray.release()).toEqual([
    { kind: "text", name: "Pasted text", path: "C:\\kept\\Pasted text.txt", about: "3 lines" },
  ]);
});

it("stops once for a project file that has gone since", async () => {
  answers = { "main.ts": "project" };
  const tray = setup();
  tray.addPaths(["main.ts"]);
  await tick();
  answers = { "kept-main.ts": "missing" };
  expect(await tray.settle()).toBe(false);
  expect(tray.items()[0].note).toBe("Not there any more");
  expect(await tray.settle()).toBe(true);
  expect(tray.release()).toEqual([]);
});

it("points at the worktree's own copy of a project file", async () => {
  answers = { "main.ts": "project" };
  const file = { kind: "file" as const, name: "a.txt", path: "a.txt" };
  const moved = await relocate("a", [file, { kind: "project", name: "main.ts", path: "main.ts" }], place);
  expect(moved).toEqual([file, { kind: "project", name: "main.ts", path: "kept-main.ts" }]);
});

it("sends terminal lines with their secrets covered until they are uncovered", async () => {
  const tray = setup();
  tray.addLines("Tests", "one\nTOKEN=abc");
  await tray.settle();
  const [{ id, name, about }] = tray.items();
  expect([name, about]).toEqual(["Tests, 2 lines", "1 covered, from the terminal"]);
  expect(await tray.textOf(id)).toBe("one\nTOKEN=••••••••");

  tray.uncover(id);
  expect(await tray.textOf(id)).toBe("one\nTOKEN=abc");
  tray.editText(id, "TOKEN=abc");
  await tray.settle();
  expect(tray.release()).toEqual([
    { kind: "text", name: "Tests, 1 line", path: "C:\\kept\\Pasted text.txt", about: "from the terminal" },
  ]);
});
