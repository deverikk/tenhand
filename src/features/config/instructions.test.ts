import { describe, expect, it } from "vitest";
import {
  bodyOf,
  countTokens,
  everySession,
  instructionGroups,
  placesToLook,
  type InstructionFile,
} from "./instructions";

const ROOT = "C:\\code\\app";

const file = (path: string, more: Partial<InstructionFile> = {}): InstructionFile => ({
  path: `${ROOT}\\${path}`,
  kind: "project",
  when: "always",
  folder: ROOT,
  globs: [],
  parent: null,
  shared: true,
  text: "x".repeat(400),
  ...more,
});

const files: InstructionFile[] = [
  file("..\\..\\me\\CLAUDE.md", { kind: "yours", folder: "C:\\me\\.claude" }),
  file("CLAUDE.md"),
  file("docs\\style.md", { kind: "import", parent: `${ROOT}\\CLAUDE.md` }),
  file(".claude\\rules\\tests.md", { kind: "rule", when: "files", globs: ["*.test.ts"] }),
  file("core\\CLAUDE.md", { when: "folder", folder: `${ROOT}\\core` }),
  file("MEMORY.md", { kind: "memory" }),
  file("one.md", { kind: "note" }),
];

const named = (lookFrom: string, all = files) =>
  instructionGroups(all, lookFrom).map(({ title, rows }) => [title, ...rows.map(({ name, about }) => [name, about])]);

describe("instructionGroups", () => {
  it("says what loads every time, what waits, and why", () => {
    expect(named(ROOT)).toEqual([
      [
        "Every session",
        ["Yours", "Every project, only you"],
        ["app", "This folder"],
        ["docs/style.md", "Pulled in by app"],
      ],
      ["Only when needed", ["tests", "For files like *.test.ts"], ["core", "When Claude works in that folder"]],
      ["Written by Claude", ["Memory", "1 note about this project"]],
    ]);
  });

  it("names the folders above the one looked from", () => {
    const inside = [file("CLAUDE.md"), file("core\\CLAUDE.md", { folder: `${ROOT}\\core` })];
    expect(named(`${ROOT}\\core`, inside)).toEqual([
      ["Every session", ["app", "A folder above"], ["core", "This folder"]],
    ]);
  });

  it("counts only what every message pays for", () => {
    expect(everySession(instructionGroups(files, ROOT))).toBe(400);
  });

  it("counts only the start of a long memory index", () => {
    const [group] = instructionGroups([file("MEMORY.md", { kind: "memory", text: "ab\n".repeat(1000) })], ROOT);
    expect(group.tokens).toBe(countTokens("ab\n".repeat(200)));
  });
});

it("offers folders with instructions of their own", () => {
  expect(placesToLook(files)).toEqual([`${ROOT}\\core`]);
});

it("takes off the settings at the top", () => {
  expect(bodyOf("---\npaths: a\n---\n# Tests")).toBe("# Tests");
  expect(bodyOf("# Tests\n---\nmore")).toBe("# Tests\n---\nmore");
});
