import { describe, expect, it } from "vitest";
import { memoriesLabel, memoriesOf, recalled } from "./memories";
import type { TurnItem } from "./messages";

const FOLDER = "C:\\Users\\me\\.claude\\projects\\C--work\\memory\\";
const step = (name: string, file_path: string, status = "done") =>
  ({ kind: "tool", id: name + file_path, name, input: { file_path }, status }) as unknown as TurnItem;

describe("memoriesOf", () => {
  it("lists what was recalled, opened and saved, each once", () => {
    const { used, saved } = memoriesOf({
      memories: recalled(`${FOLDER}tax-per-line.md`, "personal"),
      items: [
        step("Read", `${FOLDER}tax-per-line.md`),
        step("Read", `${FOLDER}short_commits.md`),
        step("Read", `${FOLDER}MEMORY.md`),
        step("Read", "C:\\work\\memory\\notes.md"),
        step("Read", `${FOLDER}old.md`),
        step("Edit", `${FOLDER}old.md`),
        step("Write", `${FOLDER}refused.md`, "failed"),
      ],
    });
    expect(used.map(({ title }) => title)).toEqual(["Tax per line", "Short commits"]);
    expect(saved.map(({ title }) => title)).toEqual(["Old"]);
  });

  it("leaves out a recalled summary, which has no file", () => {
    expect(recalled("<synthesis:C:\\x>", "personal")).toEqual([]);
    expect(recalled("https://x.test/brand%20voice.md", "organization")[0]).toMatchObject({
      title: "Brand voice",
      whose: "Organization",
    });
  });
});

describe("memoriesLabel", () => {
  it("says how many", () => {
    expect([memoriesLabel(1, 0), memoriesLabel(2, 0), memoriesLabel(0, 1), memoriesLabel(2, 1)]).toEqual([
      "Used a memory",
      "Used 2 memories",
      "Saved a memory",
      "Used 2 memories, saved one",
    ]);
  });
});
