import { beforeEach, describe, expect, it } from "vitest";
import type { SessionSummary } from "./history";
import { createSelection } from "./selection";
import { busyBody, countText, namedSessions, worktreesOf } from "./severalSessions";
import type { ListedWorktree } from "./worktrees";

const listed = ["a", "b", "c", "d", "e"];

describe("selection", () => {
  let selection: ReturnType<typeof createSelection>;
  beforeEach(() => void (selection = createSelection()));

  it("adds and removes one", () => {
    selection.toggle("a");
    selection.toggle("c");
    selection.toggle("a");
    expect(selection.ids()).toEqual(["c"]);
  });

  it("adds everything in between, in both directions, from the last one picked", () => {
    selection.toggle("c");
    selection.extend("e", listed);
    expect(selection.ids()).toEqual(["c", "d", "e"]);
    selection.extend("a", listed);
    expect([...selection.ids()].sort()).toEqual(listed);
  });

  it("starts a range at the open session, or at the one clicked", () => {
    selection.extend("c", listed, "b");
    expect(selection.ids()).toEqual(["b", "c"]);
    selection.clear();
    selection.extend("d", listed, "elsewhere");
    expect(selection.ids()).toEqual(["d"]);
  });

  it("drops what is no longer listed", () => {
    selection.set(["a", "b"]);
    const before = selection.ids();
    selection.keep(listed);
    expect(selection.ids()).toBe(before);
    selection.keep(["b"]);
    expect(selection.ids()).toEqual(["b"]);
    selection.clear();
    expect(selection.on()).toBe(false);
  });

  it("can start with nothing picked and goes on until it's cleared", () => {
    selection.start();
    selection.toggle("a");
    selection.toggle("a");
    expect(selection.on()).toBe(true);
    selection.clear();
    expect(selection.on()).toBe(false);
  });
});

const session = (id: string, worktree: string | null = null) =>
  ({ id, title: `Session ${id}`, folder: "C:\\code", worktree }) as SessionSummary;
const tree = (path: string, change: Partial<ListedWorktree> = {}): ListedWorktree => ({
  path,
  branch: "x",
  main: false,
  missing: false,
  locked: false,
  changed: 0,
  added: 0,
  removed: 0,
  ahead: 0,
  behind: 0,
  ...change,
});

describe("several sessions", () => {
  it("counts and names them", () => {
    expect([countText(1), countText(3)]).toEqual(["1 session", "3 sessions"]);
    expect(namedSessions(listed.map((id) => session(id)))).toMatchObject({ more: 0 });
    const nine = namedSessions([..."abcdefghi"].map((id) => session(id)));
    expect([nine.names.length, nine.more]).toEqual([5, 4]);
    expect(busyBody([session("a")])).toContain("“Session a” is still working");
    expect(busyBody([session("a"), session("b")])).toMatch(/^2 of them/);
  });

  it("removes only worktrees that nothing would miss", () => {
    const deleting = [
      session("clean", "C:\\wt\\clean"),
      session("same", "c:/wt/clean"),
      session("dirty", "C:\\wt\\dirty"),
      session("shared", "C:\\wt\\shared"),
      session("kept", "C:\\wt\\kept"),
      session("gone", "C:\\wt\\gone"),
      session("main", "C:\\code"),
      session("none"),
    ];
    const all = [...deleting, session("other", "C:\\wt\\shared")];
    const trees = [
      tree("C:\\code", { main: true }),
      tree("C:\\wt\\clean"),
      tree("C:\\wt\\dirty", { changed: 2 }),
      tree("C:\\wt\\shared"),
      tree("C:\\wt\\kept", { locked: true }),
      tree("C:\\wt\\gone", { missing: true }),
    ];
    const found = worktreesOf(deleting, all, new Map([["C:\\code", trees]]));
    expect(found.count).toBe(4);
    expect(found.removable).toEqual([{ repo: "C:\\code", path: "C:\\wt\\clean", sessionIds: ["clean", "same"] }]);
    expect(found.stays).toBe(
      "1 has changes that aren't committed, so it stays · 1 is used by another session, so it stays · 1 is marked to keep, so it stays",
    );
  });

  it("offers nothing while the worktrees aren't known", () => {
    expect(worktreesOf([session("a", "C:\\wt\\a")], [], new Map())).toEqual({ count: 0, removable: [], stays: null });
  });
});
