import { createRoot, createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLoadPhase, SHIMMER_AFTER_MS, SLOW_AFTER_MS } from "./loadPhase";

function setup() {
  return createRoot((dispose) => {
    const [loading, setLoading] = createSignal(true);
    return { phase: createLoadPhase(loading), setLoading, dispose };
  });
}

describe("createLoadPhase", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("stays quiet at first, then shimmers, then reports a slow load", () => {
    const { phase, setLoading, dispose } = setup();
    expect(phase()).toBe("quiet");
    vi.advanceTimersByTime(SHIMMER_AFTER_MS);
    expect(phase()).toBe("shimmer");
    vi.advanceTimersByTime(SLOW_AFTER_MS - SHIMMER_AFTER_MS);
    expect(phase()).toBe("slow");
    setLoading(false);
    expect(phase()).toBe("quiet");
    dispose();
  });

  it("never shimmers when loading ends within the delay", () => {
    const { phase, setLoading, dispose } = setup();
    vi.advanceTimersByTime(SHIMMER_AFTER_MS - 1);
    setLoading(false);
    vi.advanceTimersByTime(SLOW_AFTER_MS);
    expect(phase()).toBe("quiet");
    dispose();
  });
});
