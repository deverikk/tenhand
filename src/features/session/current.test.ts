import { describe, expect, it } from "vitest";
import { current } from "./current";

describe("current view", () => {
  it("shows a project's home in place of the session", () => {
    const id = current.id();
    expect(current.showHome("C:\\code\\Navarch")).toBe(true);
    expect(current.home()).toBe("C:\\code\\Navarch");
    expect(current.open(id)).toBe(true);
    expect(current.home()).toBeNull();
    expect(current.id()).toBe(id);
  });

  it("carries a prompt and its settings into a new session and leaves the home", () => {
    current.showHome("C:\\code\\Navarch");
    current.startNew({ prompt: "Fix the tray icon", mode: "plan", model: "opus", effort: "high" });
    expect(current.home()).toBeNull();
    expect(current.session().start).toEqual({
      prompt: "Fix the tray icon",
      mode: "plan",
      model: "opus",
      effort: "high",
    });
  });

  it("stays put while a reply runs", () => {
    const id = current.id();
    current.setBusy(true);
    expect(current.showHome("C:\\code\\Navarch")).toBe(false);
    expect(current.open("other")).toBe(false);
    expect(current.open(id)).toBe(true);
    expect(current.home()).toBeNull();
    current.setBusy(false);
  });
});
