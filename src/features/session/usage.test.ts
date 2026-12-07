import { describe, expect, it } from "vitest";
import type { SDKMessage } from "./protocol";
import { formatCost, formatTokens, modelName, nextUsage, totalTokens } from "./usage";

type Result = Extract<SDKMessage, { type: "result" }>;

const spend = (input: number, output: number, cacheRead: number, cacheWrite: number, costUSD: number) => ({
  inputTokens: input,
  outputTokens: output,
  cacheReadInputTokens: cacheRead,
  cacheCreationInputTokens: cacheWrite,
  costUSD,
  webSearchRequests: 0,
  contextWindow: 200_000,
  maxOutputTokens: 32_000,
});

const result = (cost: number, modelUsage: Record<string, ReturnType<typeof spend>>) =>
  ({ type: "result", subtype: "success", total_cost_usd: cost, modelUsage }) as unknown as Result;

describe("nextUsage", () => {
  it("takes the running totals from the newest result", () => {
    const first = nextUsage(null, result(0.0074, { "claude-haiku-5-5": spend(2, 5, 0, 36903, 0.0074) }));
    const second = nextUsage(first, result(0.0095, { "claude-haiku-5-5": spend(4, 10, 27885, 45960, 0.0095) }));
    expect(second).toEqual({
      costUSD: 0.0095,
      models: [
        { model: "claude-haiku-5-5", input: 4, output: 10, cacheRead: 27885, cacheWrite: 45960, costUSD: 0.0095 },
      ],
    });
    expect(totalTokens(second!)).toBe(4 + 10 + 27885 + 45960);
  });

  it("keeps the totals when a crashed run reports zeros", () => {
    const before = nextUsage(null, result(0.5, { opus: spend(10, 10, 10, 10, 0.5) }));
    expect(nextUsage(before, result(0, {}))).toBe(before);
  });

  it("has nothing to show before anything was spent", () => {
    expect(nextUsage(null, result(0, {}))).toBeNull();
  });
});

describe("formatTokens", () => {
  it("shortens large counts", () => {
    expect(formatTokens(850)).toBe("850");
    expect(formatTokens(1000)).toBe("1k");
    expect(formatTokens(12_450)).toBe("12k");
    expect(formatTokens(9_450)).toBe("9.4k");
    expect(formatTokens(1_250_000)).toBe("1.3M");
  });
});

describe("formatCost", () => {
  it("rounds to cents and marks tiny amounts", () => {
    expect(formatCost(0)).toBe("$0");
    expect(formatCost(0.0074)).toBe("<$0.01");
    expect(formatCost(0.427)).toBe("$0.43");
    expect(formatCost(123.4)).toBe("$123");
  });
});

describe("modelName", () => {
  const models = [
    { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)", description: "" },
    { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", description: "" },
  ];

  it("names a model by what the menu calls it", () => {
    expect(modelName(models, "claude-opus-5-5")).toBe("Opus 5.5");
    expect(modelName(models, "claude-custom-1")).toBe("claude-custom-1");
  });
});
