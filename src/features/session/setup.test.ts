import { describe, expect, it } from "vitest";
import {
  appendLog,
  busyText,
  clock,
  copiedText,
  failureText,
  failureTitle,
  quietText,
  scriptLabel,
  seconds,
  type WorktreeSetup,
} from "./setup";

describe("scriptLabel", () => {
  it("names a one-command script after its command", () => {
    expect(scriptLabel("# Runs in every new worktree\n\nnpm ci\r\n")).toBe("npm ci");
  });

  it("falls back to a generic name for longer scripts", () => {
    expect(scriptLabel("npm ci\nnpm run build")).toBe("Setup script");
    expect(scriptLabel("# only comments")).toBe("Setup script");
  });
});

describe("copiedText", () => {
  it("lists the copied files", () => {
    expect(copiedText([".env"])).toBe("Copied .env");
    expect(copiedText([".env", ".env.local"])).toBe("Copied .env and .env.local");
    expect(copiedText([".env", ".env.local", ".env.test"])).toBe("Copied .env, .env.local and .env.test");
  });
});

describe("busyText", () => {
  it("names the ports something else was using", () => {
    expect(busyText([])).toBe("");
    expect(busyText([5174])).toBe("5174 was busy");
    expect(busyText([5174, 5175, 5177])).toBe("5174, 5175 and 5177 were busy");
  });
});

describe("durations", () => {
  it("shows seconds, then minutes", () => {
    expect(seconds(52_400)).toBe("52 s");
    expect(seconds(64_000)).toBe("1 min 4 s");
  });

  it("ticks like a clock", () => {
    expect(clock(41_900)).toBe("0:41");
    expect(clock(125_000)).toBe("2:05");
  });
});

describe("failureText", () => {
  const failed: WorktreeSetup = {
    branch: "feat/x",
    startedAt: 0,
    copied: [],
    port: null,
    script: "npm ci",
    scriptStartedAt: 1_000,
    status: "failed",
    how: "failed",
    code: 1,
    error: null,
    log: [],
    lastOutputAt: 1_000,
    endedAt: 23_000,
  };

  it("says which command stopped, how and when", () => {
    expect(failureText(failed)).toBe("npm ci stopped with exit code 1 after 22 s.");
  });

  it("says when the script couldn't run at all", () => {
    expect(failureText({ ...failed, code: null, error: "not found" })).toBe(
      "Couldn't run .tenhand/setup.ps1: not found",
    );
  });
});

describe("setup that didn't finish", () => {
  const setup = { script: "npm ci", how: null, lastOutputAt: 60_000 } as unknown as WorktreeSetup;

  it("says after two silent minutes that it may be stuck", () => {
    expect(quietText(setup, 179_000)).toBe("");
    expect(quietText(setup, 185_000)).toBe("Nothing printed for 2 min. It may be stuck.");
    expect(quietText({ ...setup, lastOutputAt: null }, 999_000)).toBe("");
  });

  it("tells ran too long, stopped and failed apart", () => {
    const late: WorktreeSetup = { ...setup, how: "timedOut" };
    expect(failureTitle(late)).toBe("Setup ran too long");
    expect(failureText(late)).toBe("npm ci was stopped after 10 min. Your message is waiting and hasn't been sent.");
    expect(failureTitle({ ...setup, how: "stopped" })).toBe("You stopped setup");
    expect(failureText({ ...setup, how: "stopped" })).toBe("");
    expect(failureTitle({ ...setup, how: "failed" })).toBe("Setup failed");
  });
});

describe("appendLog", () => {
  it("keeps only the latest lines", () => {
    const full = Array.from({ length: 2000 }, (_, i) => String(i));
    const next = appendLog(full, "new");
    expect(next).toHaveLength(2000);
    expect(next[0]).toBe("1");
    expect(next.at(-1)).toBe("new");
  });
});
