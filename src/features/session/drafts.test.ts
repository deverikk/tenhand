import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDrafts, type Draft } from "./drafts";

const draft = (sessionId: string, text: string, more: Partial<Draft> = {}): Draft => ({
  sessionId,
  text,
  attachments: [],
  folder: "C:\\code\\app",
  unsaved: false,
  updatedAt: 1,
  ...more,
});

describe("drafts", () => {
  beforeEach(() => void vi.useFakeTimers());

  it("saves once typing pauses", () => {
    const save = vi.fn();
    const drafts = createDrafts(save, 250);
    drafts.set(draft("a", "F"));
    drafts.set(draft("a", "Fix"));
    expect(drafts.get("a")?.text).toBe("Fix");
    vi.advanceTimersByTime(250);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].text).toBe("Fix");
  });

  it("forgets one that is emptied, and never saves an empty one", () => {
    const save = vi.fn();
    const drafts = createDrafts(save, 250);
    drafts.set(draft("a", " "));
    vi.advanceTimersByTime(250);
    expect(save).not.toHaveBeenCalled();
    drafts.set(draft("a", "Fix"));
    drafts.set(draft("a", " \n"));
    expect(drafts.get("a")).toBeUndefined();
    drafts.set(draft("a", "Fix"));
    drafts.clear("a");
    expect(drafts.get("a")).toBeUndefined();
    vi.advanceTimersByTime(250);
    expect(save.mock.calls.map(([{ text }]) => text)).toEqual([""]);
  });

  it("keeps what was typed before the saved ones came in", () => {
    const drafts = createDrafts(vi.fn());
    drafts.set(draft("a", "new"));
    drafts.load([draft("a", "old"), draft("b", "other")]);
    expect([drafts.get("a")?.text, drafts.get("b")?.text, drafts.loaded()]).toEqual(["new", "other", true]);
  });

  it("finds the message begun for a new session in a project", () => {
    const drafts = createDrafts(vi.fn());
    drafts.load([
      draft("saved", "x"),
      draft("old", "x", { unsaved: true, updatedAt: 1 }),
      draft("new", "x", { unsaved: true, updatedAt: 2 }),
      draft("else", "x", { unsaved: true, updatedAt: 3, folder: "C:\\code\\other" }),
    ]);
    expect(drafts.unsavedIn("c:/code/app/")?.sessionId).toBe("new");
    expect(drafts.unsavedIn("C:\\none")).toBeUndefined();
  });
});
