import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStagger } from "./motion";

describe("createStagger", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["performance"] }));
  afterEach(() => vi.useRealTimers());

  it("starts rows that appear together one after another", () => {
    const delay = createStagger(200);
    expect(["a", "b", "c"].map(delay)).toEqual([0, 40, 80]);
  });

  it("never keeps a late row waiting for a long list", () => {
    const delay = createStagger(200);
    const delays = Array.from({ length: 20 }, (_, i) => delay(String(i))!);
    expect(Math.max(...delays)).toBe(200);
  });

  it("picks up where a remounted row was, and leaves a settled one alone", () => {
    const delay = createStagger(200);
    delay("a");
    vi.advanceTimersByTime(50);
    expect(delay("a")).toBe(-50);
    vi.advanceTimersByTime(150);
    expect(delay("a")).toBeNull();
  });

  it("doesn't delay a row that comes later on its own", () => {
    const delay = createStagger(200);
    delay("a");
    vi.advanceTimersByTime(1000);
    expect(delay("b")).toBe(0);
  });
});
