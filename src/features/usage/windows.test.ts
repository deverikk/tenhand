import { beforeEach, expect, it, vi } from "vitest";
import { has, savedWindows } from "./windows";

const stored = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => stored.set(key, value),
});
beforeEach(() => stored.clear());

const HOUR = 3_600_000;
const window = (id: string, hours: number) => ({ id, resetsAt: hours * HOUR });

it("knows a window again when its reset moves by seconds, but not the next one", () => {
  const seen = [window("five_hour", 5)];
  expect(has(seen, { id: "five_hour", resetsAt: 5 * HOUR + 900 })).toBe(true);
  expect(has(seen, window("five_hour", 10))).toBe(false);
  expect(has(seen, window("seven_day", 5))).toBe(false);
});

it("remembers each window once and forgets passed ones", () => {
  const saved = savedWindows("test");
  saved.add([window("five_hour", 5), window("seven_day", 100)], 0);
  expect(saved.add([window("five_hour", 5)], 0)).toHaveLength(2);
  expect(saved.add([window("five_hour", 10)], 6 * HOUR)).toEqual([window("seven_day", 100), window("five_hour", 10)]);
  stored.set("test", "{broken");
  expect(saved.load()).toEqual([]);
});
