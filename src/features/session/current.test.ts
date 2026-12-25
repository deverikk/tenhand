import { describe, expect, it } from "vitest";
import { current } from "./current";

describe("two sessions side by side", () => {
  const ids = () => current.sides().map(({ id }) => id);
  const only = (id: string) => {
    while (current.split()) current.closeSide(current.id());
    current.open(id);
  };

  it("puts the second one on the right and types there", () => {
    only("a");
    const left = current.session();
    current.openBeside("b");
    expect(ids()).toEqual(["a", "b"]);
    expect(current.id()).toBe("b");
    expect(current.sides()[0]).toBe(left);
    expect(current.visible()).toEqual(["a", "b"]);
  });

  it("replaces only the side in use, and never shows a session twice", () => {
    only("a");
    current.openBeside("b");
    current.activate(0);
    current.open("c");
    expect(ids()).toEqual(["c", "b"]);
    current.open("b");
    expect(ids()).toEqual(["c", "b"]);
    expect(current.id()).toBe("b");
    current.openBeside("d");
    expect(ids()).toEqual(["c", "d"]);
  });

  it("lands where it is dropped, and changes places when it is open already", () => {
    only("a");
    current.openBeside("b", "left");
    expect(ids()).toEqual(["b", "a"]);
    expect(current.id()).toBe("b");
    current.openBeside("b", "right");
    expect(ids()).toEqual(["a", "b"]);
    expect(current.id()).toBe("b");
    current.openBeside("c", "left");
    expect(ids()).toEqual(["c", "b"]);
  });

  it("goes back to one when a side is closed, but not further", () => {
    only("a");
    current.openBeside("b");
    current.closeSide("a");
    expect(ids()).toEqual(["b"]);
    current.closeSide("b");
    expect(ids()).toEqual(["b"]);
  });

  it("sees only the tab in front when there is no room for two, and neither under a page", () => {
    only("a");
    current.openBeside("b");
    current.setNarrow(true);
    expect(current.visible()).toEqual(["b"]);
    current.setNarrow(false);
    current.showHome("C:\\code\\Tenhand");
    expect(current.visible()).toEqual([]);
    current.open("a");
    expect(ids()).toEqual(["a", "b"]);
    only("a");
  });
});

describe("current view", () => {
  it("shows a project's home in place of the session", () => {
    const id = current.id();
    current.showHome("C:\\code\\Tenhand");
    expect(current.home()).toBe("C:\\code\\Tenhand");
    current.open(id);
    expect(current.home()).toBeNull();
    expect(current.id()).toBe(id);
  });

  it("carries a prompt and its settings into a new session and leaves the home", () => {
    current.showHome("C:\\code\\Tenhand");
    current.startNew({ prompt: "Fix the tray icon", mode: "plan", model: "opus", effort: "high" });
    expect(current.home()).toBeNull();
    expect(current.session().start).toEqual({
      prompt: "Fix the tray icon",
      mode: "plan",
      model: "opus",
      effort: "high",
    });
  });

  it("shows a project's worktrees as a page of their own", () => {
    current.showWorktrees("C:\\code\\Tenhand");
    expect(current.worktrees()).toBe("C:\\code\\Tenhand");
    expect(current.home()).toBeNull();
    expect(current.onPage()).toBe(true);
    current.startNew();
    expect(current.onPage()).toBe(false);
  });

  it("keeps the session it is showing when opened again", () => {
    current.startNew({ prompt: "Write the docs" });
    const shown = current.session();
    current.open(shown.id);
    expect(current.session()).toBe(shown);
  });

  it("reopens a new session as saved after a page, so its first prompt isn't sent again", () => {
    current.startNew({ prompt: "Write the docs" });
    const id = current.id();
    current.showHome("C:\\code\\Tenhand");
    current.open(id);
    expect(current.session()).toEqual({ id, saved: true });
    expect(current.home()).toBeNull();
  });

  it("starts a fresh session on a branch with its message ready, leaving any page", () => {
    const before = current.id();
    current.showWorktrees("C:\\code\\Tenhand");
    const on = { title: "Fix CI on #112", branch: "feat/search", project: "C:\\code\\Tenhand", draft: "CI failed" };
    current.startOnBranch(on);
    expect(current.onPage()).toBe(false);
    expect(current.id()).not.toBe(before);
    expect(current.session()).toMatchObject({ saved: false, onBranch: on });
    expect(current.session().start).toBeUndefined();
  });
});
