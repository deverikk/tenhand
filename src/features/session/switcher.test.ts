import { describe, expect, it } from "vitest";
import { noteViewed, switchOrder } from "./switcher";

const session = (id: string, updatedAt: number) => ({ id, updatedAt });

describe("noteViewed", () => {
  it("moves a viewed session to the front without repeating it", () => {
    expect(noteViewed(["a", "b", "c"], "c")).toEqual(["c", "a", "b"]);
    expect(noteViewed([], "a")).toEqual(["a"]);
  });

  it("keeps the list short", () => {
    const many = Array.from({ length: 60 }, (_, i) => `s${i}`);
    expect(noteViewed(many, "new")).toHaveLength(50);
  });
});

describe("switchOrder", () => {
  const sessions = [session("a", 1), session("b", 4), session("c", 3), session("d", 2)];

  it("leaves out the session on screen and puts the last viewed first", () => {
    expect(switchOrder(sessions, ["a", "c", "d"], "a").map((s) => s.id)).toEqual(["c", "d", "b"]);
  });

  it("orders sessions never viewed by latest activity", () => {
    expect(switchOrder(sessions, [], null).map((s) => s.id)).toEqual(["b", "c", "d", "a"]);
  });

  it("does not reorder the list it was given", () => {
    switchOrder(sessions, ["d"], null);
    expect(sessions.map((s) => s.id)).toEqual(["a", "b", "c", "d"]);
  });
});
