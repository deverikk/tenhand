import { describe, expect, it } from "vitest";
import { current } from "./current";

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

  it("reviews a session's changes on a page and goes back to it", () => {
    const id = current.id();
    current.showReview(id);
    expect(current.review()).toBe(id);
    expect(current.onPage()).toBe(true);
    current.open(id);
    expect(current.review()).toBeNull();
    expect(current.id()).toBe(id);
  });
});
