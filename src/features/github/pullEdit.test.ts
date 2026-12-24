import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Reviewer } from "./pullEdit";

const saved = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => saved.set(key, value),
  removeItem: (key: string) => saved.delete(key),
});

const {
  changedPart,
  editKey,
  isUnsaved,
  matching,
  parseEdits,
  pullEdits,
  reviewChanges,
  reviewerGroups,
  reviewerLine,
  weightiest,
  whyNot,
} = await import("./pullEdit");

const KEY = editKey("a/b", 7);
const NOW = new Date(2026, 11, 24, 12).getTime();
const reviewer = (id: string, state: Reviewer["state"], more: Partial<Reviewer> = {}): Reviewer => ({
  id,
  name: id,
  team: false,
  state,
  at: null,
  ...more,
});

describe("text typed over a pull request's own", () => {
  beforeEach(() => pullEdits.drop(KEY));

  it("is kept over a restart only when it differs", () => {
    pullEdits.start(KEY, { title: "A", body: "x\r\ny" });
    expect(saved.size).toBe(0);
    pullEdits.write(KEY, { body: "x\nz" });
    const after = parseEdits([...saved.values()][0]);
    expect(after[KEY]).toEqual({ before: { title: "A", body: "x\ny" }, after: { title: "A", body: "x\nz" } });
    pullEdits.write(KEY, { body: "x\ny" });
    expect(isUnsaved(pullEdits.of(KEY)!)).toBe(false);
    expect(saved.size).toBe(0);
  });

  it("goes on where you stopped, but starts from GitHub's text when nothing was typed", () => {
    pullEdits.start(KEY, { title: "A", body: "" });
    pullEdits.start(KEY, { title: "B", body: "" });
    expect(pullEdits.of(KEY)?.after.title).toBe("B");
    pullEdits.write(KEY, { title: "Mine" });
    pullEdits.start(KEY, { title: "C", body: "" });
    expect(pullEdits.of(KEY)).toEqual({ before: { title: "B", body: "" }, after: { title: "Mine", body: "" } });
  });

  it("keeps yours when you have seen what is on GitHub", () => {
    pullEdits.start(KEY, { title: "A", body: "" });
    pullEdits.write(KEY, { title: "Mine" });
    pullEdits.seen(KEY, { title: "Theirs", body: "new" });
    expect(pullEdits.of(KEY)).toEqual({
      before: { title: "Theirs", body: "new" },
      after: { title: "Mine", body: "" },
    });
  });

  it("ignores damaged saves", () => {
    expect(parseEdits("{")).toEqual({});
    expect(parseEdits('{"a/b#1":{"before":{"title":"x"}},"a/b#2":null}')).toEqual({});
  });

  it("says which part changed", () => {
    const before = { title: "A", body: "x" };
    expect(changedPart({ before, after: { title: "B", body: "x" } })).toBe("title");
    expect(changedPart({ before, after: { title: "A", body: "y" } })).toBe("description");
    expect(changedPart({ before, after: { title: "B", body: "y" } })).toBe("title and description");
  });
});

describe("reviewers", () => {
  it("are described in a few words", () => {
    const asked = (days: number) =>
      reviewerLine(reviewer("mira", "asked", { at: new Date(2026, 11, 24 - days, 23).toISOString() }), NOW);
    expect(asked(0)).toBe("mira, asked today");
    expect(asked(1)).toBe("mira, asked yesterday");
    expect(asked(4)).toBe("mira, asked 3 d ago");
    expect(reviewerLine(reviewer("jonas", "approved"), NOW)).toBe("jonas, approved");
    expect(reviewerLine(reviewer("ana", "changes"), NOW)).toBe("ana, asked for changes");
  });

  it("who are here come first, and can be asked again after a review", () => {
    const groups = reviewerGroups(
      {
        suggested: [{ id: "mira", name: "mira", team: false, why: "Worked on index.ts" }],
        everyone: [
          { id: "jonas", name: "jonas", team: false, why: null },
          { id: "core", name: "Core", team: true, why: "Team, 4 people" },
        ],
      },
      [reviewer("jonas", "approved"), reviewer("owners", "asked", { team: true })],
    );
    expect(groups).toEqual([
      {
        title: "Suggested",
        picks: [
          { key: "jonas", name: "jonas", note: "Ask again" },
          { key: "team:owners", name: "owners" },
          { key: "mira", name: "mira", note: "Worked on index.ts" },
        ],
      },
      { title: "Everyone", picks: [{ key: "team:core", name: "Core", note: "Team, 4 people" }] },
    ]);
    expect(matching(groups, " MIR ")).toEqual([
      { title: "Suggested", picks: [{ key: "mira", name: "mira", note: "Worked on index.ts" }] },
    ]);
  });

  it("are asked or let off only when the ticks changed", () => {
    const here = [reviewer("mira", "asked"), reviewer("core", "asked", { team: true }), reviewer("jonas", "approved")];
    expect(reviewChanges(here, new Set(["mira", "team:core"]))).toEqual({ ask: [], takeBack: [] });
    expect(reviewChanges(here, new Set(["mira", "jonas", "team:docs"]))).toEqual({
      ask: [
        { id: "jonas", team: false },
        { id: "docs", team: true },
      ],
      takeBack: [{ id: "core", team: true }],
    });
  });

  it("are looked for by the files changed most", () => {
    const file = (path: string, status: string, added: number | null, oldPath: string | null = null) => ({
      path,
      oldPath,
      status,
      added,
      removed: 0,
      similarity: null,
    });
    expect(
      weightiest([
        file("small.ts", "M", 1),
        file("new.ts", "A", 900),
        file("logo.png", "M", null),
        file("big.ts", "R", 50, "old.ts"),
      ] as never),
    ).toEqual(["old.ts", "small.ts", "logo.png"]);
  });
});

it("says why GitHub refused", () => {
  expect(whyNot({ kind: "offline" })).toBe("GitHub can't be reached");
  expect(whyNot({ kind: "noAccess" })).toBe("Your account isn't allowed to");
  expect(whyNot({ kind: "failed", message: "Validation Failed." })).toBe("Validation Failed");
});
