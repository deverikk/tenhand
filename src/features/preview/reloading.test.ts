import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEditWatch, createReloader, parsePreviewSettings, type PageNow } from "./reloading";

const still: PageNow = { live: false, typing: false, x: 0, y: 120 };

describe("loading a page again after an edit", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const page = (now: PageNow) => {
    const state = { is: "ready" as "ready" | "wait" | "gone", now, reloads: [] as PageNow[] };
    const reloader = createReloader({
      state: () => state.is,
      look: async () => state.now,
      reload: (seen) => void state.reloads.push(seen),
    });
    return { state, reloader };
  };

  it("happens once for edits that follow each other", async () => {
    const { state, reloader } = page(still);
    reloader.ask();
    await vi.advanceTimersByTimeAsync(200);
    reloader.ask();
    await vi.advanceTimersByTimeAsync(5000);
    expect(state.reloads).toEqual([still]);
  });

  it("is left to a page that updates by itself", async () => {
    const { state, reloader } = page({ ...still, live: true });
    reloader.ask();
    await vi.advanceTimersByTimeAsync(5000);
    expect(state.reloads).toEqual([]);
  });

  it("waits while the user types, or the page is out of sight", async () => {
    const { state, reloader } = page({ ...still, typing: true });
    reloader.ask();
    await vi.advanceTimersByTimeAsync(5000);
    expect(state.reloads).toEqual([]);
    state.now = still;
    state.is = "wait";
    await vi.advanceTimersByTimeAsync(5000);
    expect(state.reloads).toEqual([]);
    state.is = "ready";
    await vi.advanceTimersByTimeAsync(1500);
    expect(state.reloads).toEqual([still]);
  });

  it("ends with the preview, or when it is turned off", async () => {
    const closed = page(still);
    closed.state.is = "gone";
    closed.reloader.ask();
    const off = page(still);
    off.reloader.ask();
    off.reloader.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect([...closed.state.reloads, ...off.state.reloads]).toEqual([]);
  });
});

describe("edits in a session", () => {
  const uses = (id: string, name: string) => ({
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name }] },
  });
  const answers = (id: string, is_error = false) => ({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: id, is_error }] },
  });
  const watch = () => {
    const seen: string[] = [];
    const edits = createEditWatch(
      new Set(["Edit"]),
      () => void seen.push("edit"),
      () => void seen.push("done"),
    );
    return { seen, edits };
  };

  it("count once they went through, and again when Claude is done", () => {
    const { seen, edits } = watch();
    edits.message(uses("1", "Edit"));
    expect(seen).toEqual([]);
    edits.message(answers("1"));
    edits.message({ type: "result" });
    edits.ended();
    expect(seen).toEqual(["edit", "done"]);
  });

  it("don't count when they failed or only read", () => {
    const { seen, edits } = watch();
    for (const [id, name] of [
      ["1", "Edit"],
      ["2", "Read"],
    ])
      edits.message(uses(id, name));
    edits.message(answers("1", true));
    edits.message(answers("2"));
    edits.message({ type: "user", message: { content: "hello" } });
    edits.message({ type: "result" });
    expect(seen).toEqual([]);
  });

  it("count when Claude is stopped after one", () => {
    const { seen, edits } = watch();
    edits.message(uses("1", "Edit"));
    edits.message(answers("1"));
    edits.ended();
    expect(seen).toEqual(["edit", "done"]);
  });
});

describe("the setting", () => {
  it("is off until chosen", () => {
    for (const raw of [null, "broken", "null", '{"reload":"often"}'])
      expect(parsePreviewSettings(raw)).toEqual({ reload: "off" });
    expect(parsePreviewSettings('{"reload":"edit"}')).toEqual({ reload: "edit" });
  });
});
