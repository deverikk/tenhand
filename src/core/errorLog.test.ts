import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { captureErrors, describeAll, limiter } from "./errorLog";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const originalError = console.error;
const listeners = new Map<string, (event: unknown) => void>();

beforeEach(() => {
  console.error = vi.fn();
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("addEventListener", (type: string, listener: (event: unknown) => void) =>
    listeners.set(type, listener),
  );
});

afterEach(() => {
  console.error = originalError;
  vi.unstubAllGlobals();
  listeners.clear();
});

const logged = () => vi.mocked(invoke).mock.calls.map(([, args]) => (args as { message: string }).message);

test("describes an error by its first line and its stack", () => {
  const error = new TypeError("could not read\nthe reply was: hello");
  error.stack = "TypeError: could not read\nthe reply was: hello\n    at run (index.js:10:5)";
  expect(describeAll(["[files] failed", error])).toBe(
    "[files] failed TypeError: could not read\n    at run (index.js:10:5)",
  );
});

test("never writes out objects", () => {
  expect(describeAll(["[session]", { prompt: "secret" }, ["secret"], () => "secret", null, 3])).toBe(
    "[session] [Object] [Array] [function] null 3",
  );
  expect(describeAll([Object.create(null)])).toBe("[object]");
});

test("keeps only the first line of text", () => {
  expect(describeAll(["could not commit\nconst password = 1;"])).toBe("could not commit");
});

test("records console errors, uncaught errors and rejections", () => {
  const shown = console.error;
  captureErrors();
  console.error("[app] failed", "why");
  listeners.get("error")!({ message: "Script error." });
  listeners.get("unhandledrejection")!({ reason: "not found" });
  expect(shown).toHaveBeenCalledWith("[app] failed", "why");
  expect(logged()).toEqual(["[app] failed why", "[uncaught] Script error.", "[unhandled rejection] not found"]);
});

test("a log that can't be reached never throws", async () => {
  captureErrors();
  vi.mocked(invoke).mockImplementationOnce(() => {
    throw new Error("no Tauri");
  });
  expect(() => console.error("first")).not.toThrow();
  vi.mocked(invoke).mockRejectedValueOnce(new Error("gone"));
  console.error("second");
  await Promise.resolve();
  expect(invoke).toHaveBeenCalledTimes(2);
});

test("limits how many are let through each minute", () => {
  const allowed = limiter(2);
  expect([0, 1, 2].map(allowed)).toEqual([true, true, false]);
  expect(allowed(60_000)).toBe(true);
});
