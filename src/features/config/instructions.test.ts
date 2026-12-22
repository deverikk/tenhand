import { describe, expect, it } from "vitest";
import {
  bodyOf,
  countTokens,
  everySession,
  instructionGroups,
  newInstructions,
  newPlaces,
  placesToLook,
  sizeChange,
  swapImport,
  withoutImports,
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

describe("a file that isn't there yet", () => {
  const HOME = "C:\\me\\.claude";
  const kindAt = (path: string) => {
    const made = newInstructions(path, HOME, ROOT);
    return made && [made.kind, made.when];
  };

  it("knows what it will be from where it goes", () => {
    expect(newPlaces(HOME, ROOT, "app").map(({ path }) => kindAt(path))).toEqual([
      ["yours", "always"],
      ["project", "always"],
      ["private", "always"],
    ]);
    expect(kindAt(`${ROOT}\\core\\CLAUDE.md`)).toEqual(["project", "folder"]);
    expect(kindAt(`${ROOT}\\.claude\\skills\\a\\SKILL.md`)).toBeNull();
  });

  it("offers only your own without a project", () => {
    expect(newPlaces(HOME, null, "").map(({ label }) => label)).toEqual(["For every project"]);
  });
});

it("changes only the line that names a missing file", () => {
  expect(swapImport("see @a.md\n@b.md", "b.md", "c d.md")).toBe("see @a.md\n@c\\ d.md");
});

it("leaves lines that only pull in a file out of the preview", () => {
  expect(withoutImports("# A\n@docs/a.md\nsee @b.md")).toBe("# A\n\nsee @b.md");
});

it("says how much an edit adds or saves", () => {
  expect(sizeChange(30, 10, String)).toBe(", 20 more than before");
  expect(sizeChange(10, 30, String)).toBe(", 20 less than before");
  expect(sizeChange(10, 10, String)).toBe("");
});
