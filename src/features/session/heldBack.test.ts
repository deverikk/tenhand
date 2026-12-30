import { createRoot } from "solid-js";
import { expect, it, vi } from "vitest";

const asked: object[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (_name: string, args: { folder: string; onlyWorksThere: boolean }) => {
    asked.push(args);
    return { asked: args.onlyWorksThere ? [{ key: "skill" }] : [] };
  },
}));
vi.mock("../../core", () => ({ activePage: { get: () => null } }));
const { createHeldHooks } = await import("./heldBack");

it("looks at skills where a session works, besides everything where it starts", async () => {
  const { start, work, dispose } = createRoot((dispose) => ({
    start: createHeldHooks(() => "C:\\studio"),
    work: createHeldHooks(() => "C:\\studio\\web", true),
    dispose,
  }));
  await vi.waitFor(() => expect(work.names()).toEqual(["skill"]));
  expect(start.names()).toEqual([]);
  expect(asked).toEqual([
    { folder: "C:\\studio", onlyWorksThere: false },
    { folder: "C:\\studio\\web", onlyWorksThere: true },
  ]);
  dispose();
});
