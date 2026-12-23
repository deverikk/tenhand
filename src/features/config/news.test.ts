import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  return vi.fn(async () => undefined);
});
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { drafts } from "./drafts";
import { change, createNews, setNow, setWatching } from "./news";

describe("news", () => {
  let start = Date.now();
  beforeEach(() => {
    vi.useFakeTimers({ now: (start += 1_000_000) });
    setWatching(true);
  });
  afterEach(() => vi.useRealTimers());

  it("notes what others added or changed, until you've looked", () => {
    const news = createNews();
    news.see("app", [["a", "1"]]);
    expect(news.note("a", false)).toBeUndefined();
    news.see("app", [
      ["a", "2"],
      ["b", "1"],
    ]);
    expect(news.note("a", false)).toBe("Changed just now");
    expect(news.note("b", false)).toBe("Added just now");
    news.looked("a");
    expect(news.note("a", false)).toBeUndefined();
  });

  it("stops saying just now, and lets the open one go", () => {
    const news = createNews();
    news.see("app", [["a", "1"]]);
    news.see("app", [["a", "2"]]);
    setNow(Date.now() + 61_000);
    expect(news.note("a", false)).toBe("Changed since you looked");
    expect(news.note("a", true)).toBeUndefined();
  });

  it("doesn't say just now about what happened unwatched", () => {
    setWatching(false);
    const news = createNews();
    news.see("app", [["a", "1"]]);
    news.see("app", [["a", "2"]]);
    expect(news.note("a", false)).toBe("Changed since you looked");
  });

  it("is quiet about your own changes and another project", async () => {
    const news = createNews();
    news.see("app", [["a", "1"]]);
    await change("save_config_file", {});
    news.see("app", [["a", "2"]]);
    vi.advanceTimersByTime(2000);
    news.see("app", [["a", "2"]]);
    expect(news.note("a", false)).toBeUndefined();
    news.see("app", [["a", "theirs"]]);
    await change("save_config_file", {});
    news.see("app", [["a", "mine again"]]);
    expect(news.note("a", false)).toBeUndefined();
    news.see("other", [["b", "1"]]);
    expect(news.note("b", false)).toBeUndefined();
  });

  it("keeps your text when its file is deleted", () => {
    const news = createNews();
    drafts.write("a", "mine", "1");
    news.see("app", [["a", "1"]]);
    news.see("app", []);
    expect(drafts.get("a")).toEqual({ text: "mine", before: null });
    drafts.drop("a");
  });
});
