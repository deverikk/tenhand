import { describe, expect, it } from "vitest";
import { changesText, editedFiles, givenText, givenTo, madeHere, nextStep, problemsOf } from "./details";
import type { Turn } from "./messages";
import type { KnownPull, MarkState } from "./pullMarks";
import type { ToolCall } from "./ToolCard";
import { SHOW_ARTIFACT } from "./tools";

const CWD = "C:\\work";
const pull = (state: MarkState) => ({ mark: { state } }) as KnownPull;

const tool = (name: string, input: Record<string, unknown>, more: Partial<ToolCall> = {}): ToolCall => ({
  kind: "tool",
  id: crypto.randomUUID(),
  name,
  summary: "",
  status: "done",
  input,
  ...more,
});
const write = (path: string, created = true) =>
  tool("Write", { file_path: path }, { patch: { added: 1, removed: 0, created } });
const turnsOf = (...items: ToolCall[]) => [{ items }] as unknown as Turn[];

describe("nextStep", () => {
  const at = { running: false, uncommitted: 0, ahead: 0, onGithub: true, pulls: [] };

  it("goes from committing to a pull request to merging it", () => {
    expect(nextStep({ ...at, uncommitted: 2, running: true })).toBeNull();
    expect(nextStep({ ...at, uncommitted: 2, ahead: 1, pulls: [pull("open")] })).toBe("commit");
    expect(nextStep({ ...at, ahead: 2 })).toBe("openPull");
    expect(nextStep({ ...at, ahead: 2, pulls: [pull("merged"), pull("ready")] })).toBe("pull");
    expect(nextStep({ ...at, ahead: 2, pulls: [pull("merged")] })).toBeNull();
  });

  it("merges here without GitHub, and offers nothing without a branch", () => {
    expect(nextStep({ ...at, ahead: 2, onGithub: false })).toBe("merge");
    expect(nextStep({ ...at, ahead: null })).toBeNull();
  });
});

describe("changesText", () => {
  it("counts files until they are committed", () => {
    expect(changesText({ running: true, uncommitted: 6, ahead: 0, files: 6 })).toBe("in 6 files so far");
    expect(changesText({ running: false, uncommitted: 1, ahead: 2, files: 1 })).toBe("in 1 file");
    expect(changesText({ running: false, uncommitted: 0, ahead: 2, files: 6 })).toBe("in 2 commits");
  });
});

describe("madeHere", () => {
  it("lists artifacts and files to read, newest first, and leaves source to Changes", () => {
    const turns = turnsOf(
      write("C:\\work\\notes.md"),
      write("C:\\work\\src\\main.ts"),
      write("C:\\work\\README.md", false),
      write("C:\\work\\.artifacts\\plan.html"),
      write("C:\\work\\.claude\\rules.md"),
      tool(SHOW_ARTIFACT, { name: "chart.html" }),
      write("C:\\work\\notes.md"),
      tool("Write", { file_path: "C:\\work\\failed.md" }, { status: "failed" }),
    );
    expect(madeHere(turns, CWD).map(({ kind, name }) => `${kind} ${name}`)).toEqual([
      "file notes.md",
      "artifact chart.html",
      "artifact plan.html",
    ]);
  });
});

describe("editedFiles", () => {
  it("counts edits to files that weren't made here", () => {
    const edit = tool("Edit", { file_path: "C:\\work\\packing-list.md" });
    const turns = turnsOf(edit, edit, write("C:\\work\\new.md"));
    const files = editedFiles(turns, CWD, madeHere(turns, CWD));
    expect(files.map(({ name, edits }) => [name, edits])).toEqual([["packing-list.md", 2]]);
  });
});

describe("what Claude was given", () => {
  const reading = {
    memory: [
      { path: "C:\\work\\CLAUDE.md", type: "Project", tokens: 24_000 },
      { path: "C:\\Users\\me\\.claude\\CLAUDE.md", type: "User", tokens: 100 },
      { path: "C:\\Users\\me\\.claude\\projects\\x\\memory\\MEMORY.md", type: "AutoMem", tokens: 900 },
    ],
    servers: [
      { name: "claude.ai GitHub", status: "connected" as const },
      { name: "claude.ai Linear", status: "needs-auth" as const },
      { name: "figma", status: "failed" as const },
    ],
  };

  it("sums up in one line", () => {
    const given = givenTo(reading, []);
    expect(given.instructions.map((file) => file.whose)).toEqual(["This project", "Yours, everywhere"]);
    expect(givenText(given)).toBe("2 instruction files, memory, 1 connector");
    expect(givenText(givenTo({ memory: [], servers: [] }, []))).toBe("");
  });

  it("speaks up about connectors that used to work, and long instructions", () => {
    const texts = (worked: string[], off: string[] = []) =>
      problemsOf(reading, off, new Set(worked)).map(({ text }) => text);
    expect(texts([])).toEqual(["CLAUDE.md is very long, 24k"]);
    expect(texts(["claude.ai Linear", "figma"], ["figma"])).toEqual([
      "Linear needs you to sign in again",
      "CLAUDE.md is very long, 24k",
    ]);
  });
});
