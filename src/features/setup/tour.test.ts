import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PRACTICE, stepAt, tourSteps } from "./tour";

vi.hoisted(() => {
  globalThis.localStorage ??= { getItem: () => null, setItem: () => {} } as unknown as Storage;
});

const sources = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.|[\\/]tour\.ts$/.test(path) ? [readFileSync(path, "utf8")] : [];
  });

describe("tourSteps", () => {
  it("only names commands that exist and have a shortcut", () => {
    const code = sources(join(import.meta.dirname, "..")).join("\n");
    const named = [...tourSteps.flatMap((step) => step.hints), ...PRACTICE].flatMap(({ command }) => command ?? []);
    expect(named.length).toBeGreaterThan(5);
    for (const id of named) {
      const registered = code.split(`id: "${id}",`)[1]?.split("run")[0] ?? "";
      expect(registered, id).toContain("keybinding:");
    }
  });

  it("keeps every step short", () => {
    for (const { hints, text, id } of tourSteps) {
      expect(hints.length, id).toBeLessThanOrEqual(3);
      expect(text.length, id).toBeLessThanOrEqual(180);
    }
    expect(new Set(tourSteps.map(({ id }) => id)).size).toBe(tourSteps.length);
  });
});

describe("stepAt", () => {
  it("stays inside the tour", () => {
    expect(stepAt(-1)).toBe(0);
    expect(stepAt(3)).toBe(3);
    expect(stepAt(99)).toBe(tourSteps.length - 1);
  });
});
