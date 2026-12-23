import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  keepDefaultEfforts,
  loadSavedModels,
  matchModel,
  modelLabel,
  modelMenuOptions,
  saveModels,
  unusualModel,
} from "./models";

const models = [
  { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)", description: "Opus 5.5" },
  { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", description: "Everyday work" },
  { value: "haiku", resolvedModel: "claude-haiku-5-5", displayName: "Haiku 5.5", description: "Quick answers" },
  { value: "claude-opus-4-8", resolvedModel: "claude-opus-4-8", displayName: "Opus 4.8", description: "Everyday work" },
];

describe("modelMenuOptions", () => {
  it("folds the default into the model it stands for and keeps older versions for a second step", () => {
    expect(modelMenuOptions(models)).toEqual([
      { value: "default", alias: "opus", label: "Opus 5.5", detail: "Everyday work", isDefault: true },
      { value: "haiku", label: "Haiku 5.5", detail: "Quick answers" },
      { value: "claude-opus-4-8", label: "Opus 4.8", extra: true },
    ]);
  });

  it("keeps the default row when no current model matches it", () => {
    const pinnedOld = [{ ...models[0], resolvedModel: "claude-opus-4-8" }, ...models.slice(1)];
    expect(modelMenuOptions(pinnedOld)[0]).toEqual({
      value: "default",
      label: "Default (recommended)",
      detail: "Opus 5.5",
    });
  });
});

describe("modelLabel", () => {
  it("names the model the default stands for", () => {
    expect(modelLabel(models, "default")).toBe("Opus 5.5");
    expect(modelLabel(models, "haiku")).toBe("Haiku 5.5");
  });

  it("shows an id it doesn't know as it is", () => {
    expect(modelLabel(models, "claude-custom-1")).toBe("claude-custom-1");
  });
});

describe("unusualModel", () => {
  it("names a model only when it isn't the default one", () => {
    expect(unusualModel(models, null, null)).toBeNull();
    expect(unusualModel(models, "opus", null)).toBeNull();
    expect(unusualModel(models, "haiku", null)).toBe("Haiku 5.5");
  });

  it("goes by the model the session really uses", () => {
    expect(unusualModel(models, "haiku", "claude-opus-5-5")).toBeNull();
    expect(unusualModel(models, null, "claude-haiku-5-5")).toBe("Haiku 5.5");
  });
});

describe("matchModel", () => {
  it("keeps the choice when Claude Code runs the model it stands for", () => {
    expect(matchModel(models, null, "claude-opus-5-5")).toBe("default");
    expect(matchModel(models, "haiku", "claude-haiku-5-5")).toBe("haiku");
    expect(matchModel(models, "claude-opus-4-8", "claude-opus-4-8")).toBe("claude-opus-4-8");
  });

  it("follows a model chosen somewhere else", () => {
    expect(matchModel(models, null, "claude-haiku-5-5")).toBe("haiku");
    expect(matchModel(models, "haiku", "claude-opus-4-8")).toBe("claude-opus-4-8");
    expect(matchModel(models, "haiku", "claude-custom-1")).toBe("claude-custom-1");
  });
});

describe("keepDefaultEfforts", () => {
  it("carries known default efforts over to a list that doesn't have them yet", () => {
    const known = [{ ...models[1], defaultEffort: "high" as const }];
    const next = keepDefaultEfforts(known, models);
    expect(next[1].defaultEffort).toBe("high");
    expect(next[2].defaultEffort).toBeUndefined();
    expect(keepDefaultEfforts(known, [{ ...models[1], defaultEffort: "low" }])[0].defaultEffort).toBe("low");
  });
});

describe("saved model list", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    });
  });

  it("round-trips through localStorage", () => {
    saveModels(models);
    expect(loadSavedModels()).toEqual(models);
  });

  it("drops entries that aren't models and recovers from corrupt data", () => {
    localStorage.setItem("tenhand.session.models", JSON.stringify([models[0], { value: "x" }, null, "opus"]));
    expect(loadSavedModels()).toEqual([models[0]]);
    localStorage.setItem("tenhand.session.models", "{oops");
    expect(loadSavedModels()).toEqual([]);
  });
});
