import { describe, expect, it } from "vitest";
import { newTurn } from "./messages";
import { clashOf, clashText } from "./sameFiles";
import type { ToolStatus } from "./ToolCard";

const PROJECT = "C:\\code\\shop";
const work = (cwd: string, files: string[], name = "Edit", status: ToolStatus = "done") => ({
  folder: PROJECT,
  workingIn: cwd,
  turns: [
    {
      ...newTurn("x"),
      items: files.map((file) => ({
        kind: "tool" as const,
        id: file,
        name,
        summary: "",
        status,
        input: { file_path: file },
      })),
    },
  ],
});

describe("two sessions on the same files", () => {
  it("finds a file both change in one folder, however it is written", () => {
    const mine = work(PROJECT, ["C:/code/shop/src/Tax.ts", "C:\\code\\shop\\a.ts"]);
    expect(clashOf(mine, work(PROJECT, ["src\\tax.ts"]))).toEqual({ files: ["Tax.ts"], sameFolder: true });
  });

  it("finds the same file in two worktrees of a project", () => {
    const other = work("C:\\trees\\one", ["C:\\trees\\one\\src\\tax.ts"]);
    expect(clashOf(work(PROJECT, [`${PROJECT}\\src\\tax.ts`]), other)).toEqual({
      files: ["tax.ts"],
      sameFolder: false,
    });
    expect(clashOf(work(PROJECT, [`${PROJECT}\\src\\tax.ts`]), { ...other, folder: "C:\\code\\else" })).toBeNull();
  });

  it("says nothing about reading, failed edits or edits from before", () => {
    const mine = work(PROJECT, ["a.ts"]);
    expect(clashOf(mine, work(PROJECT, ["a.ts"], "Read"))).toBeNull();
    expect(clashOf(mine, work(PROJECT, ["a.ts"], "Edit", "failed"))).toBeNull();
    const before = work(PROJECT, ["a.ts"]);
    expect(clashOf(mine, { ...before, turns: [...before.turns, newTurn("next")] })).toBeNull();
  });

  it("names the session and the files", () => {
    const clash = (sessionId: string, ...files: string[]) => ({ sessionId, files, sameFolder: true });
    const text = (...clashes: ReturnType<typeof clash>[]) => clashText(clashes, () => "Add tax");
    expect(text(clash("a", "x.ts")).title).toBe("“Add tax” is changing x.ts too");
    expect(text(clash("a", "x", "y", "z", "q"))).toEqual({
      title: "“Add tax” is changing 4 of the same files",
      body: "x, y and 2 more. Same folder, so one can undo the other's work",
    });
    expect(text(clash("a", "x"), clash("b", "y")).title).toBe("2 other sessions are changing the same files");
  });
});
