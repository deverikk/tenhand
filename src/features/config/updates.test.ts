import { describe, expect, it } from "vitest";
import { arriving, filesChanged, folderOf, whenAdded, type Change } from "./updates";

const change = (name: string, about: Partial<Change> = {}): Change => ({
  name,
  runs: false,
  before: null,
  after: "x",
  gone: false,
  yours: false,
  ...about,
});

describe("updates", () => {
  it("says how much and when in words", () => {
    expect(filesChanged(1)).toBe("1 file changed");
    expect(filesChanged(3)).toBe("3 files changed");
    const now = new Date(2026, 11, 23);
    expect(whenAdded(new Date(2026, 11, 3).getTime(), now)).toBe("3 December");
    expect(whenAdded(new Date(2025, 0, 9).getTime(), now)).toBe("9 January 2025");
    expect(folderOf("C:\\s\\pdf\\SKILL.md")).toBe("C:\\s\\pdf");
  });

  it("checks only what comes in", () => {
    const files = arriving([change("a.md", { gone: true, after: null }), change("b.sh", { runs: true })]);
    expect(files).toEqual([{ name: "b.sh", runs: true, text: "x", size: 1 }]);
  });
});
