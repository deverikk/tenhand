import { describe, expect, it } from "vitest";
import { defaultEffort, effortLabel, effortLevel, effortLevels, effortMenuOptions } from "./effort";

const models = [
  {
    value: "opus",
    displayName: "Opus 5.5",
    description: "",
    supportsEffort: true,
    supportedEffortLevels: ["low" as const, "high" as const, "max" as const],
    defaultEffort: "high" as const,
  },
  { value: "claude-haiku-4-5", displayName: "Haiku 4.5", description: "", supportsEffort: false },
];

describe("effortLevels", () => {
  it("offers the levels the model supports", () => {
    expect(effortLevels(models, "opus")).toEqual(["low", "high", "max"]);
  });

  it("offers none for a model without effort", () => {
    expect(effortLevels(models, "claude-haiku-4-5")).toEqual([]);
  });

  it("offers every level for a model it doesn't know", () => {
    expect(effortLevels(models, "claude-custom-1")).toEqual(["low", "medium", "high", "xhigh", "max"]);
  });
});

describe("effortMenuOptions", () => {
  it("marks the level Claude Code would apply and keeps it on the default", () => {
    expect(effortMenuOptions(["low", "high", "max"], "high").map((o) => [o.value, o.level, o.isDefault])).toEqual([
      ["low", "low", false],
      ["default", "high", true],
      ["max", "max", false],
    ]);
  });

  it("offers Default as its own choice when the default level is unknown", () => {
    expect(effortMenuOptions(["low", "xhigh"]).map((option) => [option.value, option.label])).toEqual([
      ["default", "Default"],
      ["low", "Low"],
      ["xhigh", "Extra high"],
    ]);
  });
});

describe("defaultEffort", () => {
  it("reads the level the sidecar reported for the model", () => {
    expect(defaultEffort(models, "opus")).toBe("high");
    expect(defaultEffort(models, "claude-haiku-4-5")).toBeUndefined();
  });
});

describe("effortLabel", () => {
  it("names the choice for the menu button", () => {
    expect(effortLabel("default")).toBe("Default effort");
    expect(effortLabel("xhigh")).toBe("Extra high effort");
  });

  it("sends no level for the default", () => {
    expect(effortLevel("default")).toBeNull();
    expect(effortLevel("max")).toBe("max");
  });
});
