import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommandEnd } from "../session/setup";
import type { Card } from "./cards";

const invoke = vi.fn();
const saveChecks = vi.fn(async () => {});
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));
vi.mock("./cards", () => ({ board: { saveChecks } }));
vi.mock("./openCard", () => ({ openCard: vi.fn() }));
vi.mock("../../core", () => ({ executeCommand: vi.fn() }));

const { gate, runGate, stopChecks } = await import("./gate");

const card = { id: 7, worktree: "C:\\wt" } as Card;
const checks = ["Typecheck", "Tests", "Lint"].map((name) => ({ name, command: name, minutes: 10 }));

function answer(run: (command: string, id: string) => CommandEnd | Promise<CommandEnd>) {
  invoke.mockImplementation(async (name: string, args: { command: string; id: string }) => {
    if (name === "read_checks") return checks;
    if (name === "run_check") return run(args.command, args.id);
  });
}
const saved = () => (saveChecks.mock.calls[0] as unknown[])[1];

describe("runGate", () => {
  beforeEach(() => vi.clearAllMocks());

  it("goes on after a check that ran too long, and doesn't pass", async () => {
    answer((command) => (command === "Tests" ? { how: "timedOut" } : { how: "exited", code: 0 }));
    expect(await runGate(card)).toBe("failed");
    expect(saved()).toMatchObject([{ outcome: "passed" }, { outcome: "timedOut", minutes: 10 }, { outcome: "passed" }]);
  });

  it("stops the running check and doesn't run the ones after it", async () => {
    let end = (_: CommandEnd) => {};
    let running = "";
    answer((command, id) => {
      if (command !== "Tests") return { how: "exited", code: 0 };
      running = id;
      return new Promise((resolve) => (end = resolve));
    });
    const result = runGate(card);
    await vi.waitFor(() => expect(running).not.toBe(""));
    await stopChecks(card.id);
    expect(invoke).toHaveBeenCalledWith("stop_command", { id: running });
    end({ how: "stopped" });

    expect(await result).toBe("stopped");
    expect(saved()).toMatchObject([{ outcome: "passed" }, { outcome: "stopped" }, { outcome: "notRun" }]);
    expect(gate.get(card.id)).toBeUndefined();
  });

  it("runs every check again after a stop", async () => {
    answer(() => ({ how: "exited", code: 0 }));
    await stopChecks(card.id);
    expect(await runGate(card)).toBe("passed");
  });
});
