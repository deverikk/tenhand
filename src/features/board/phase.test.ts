import { describe, expect, it } from "vitest";
import { columnFor, isFailure, phaseLine } from "./columns";

describe("columnFor", () => {
  it("keeps working sessions in Running", () => {
    expect(columnFor({ kind: "starting" })).toBe("running");
    expect(columnFor({ kind: "running" })).toBe("running");
  });

  it("puts anything waiting on you, failures included, in Needs you", () => {
    expect(columnFor({ kind: "permission", detail: "Claude wants to run a command" })).toBe("needs-you");
    expect(columnFor({ kind: "setup-failed" })).toBe("needs-you");
    expect(columnFor({ kind: "failed", detail: "exited with code 1" })).toBe("needs-you");
    expect(columnFor({ kind: "stopped" })).toBe("needs-you");
  });

  it("sends only a clean finish to Review", () => {
    expect(columnFor({ kind: "done" })).toBe("review");
    expect(columnFor(null)).toBeNull();
  });
});

describe("phaseLine", () => {
  it("reads like the card's status line", () => {
    expect(phaseLine({ kind: "starting" })).toBe("Creating worktree");
    expect(phaseLine({ kind: "failed", detail: "exited with code 1" })).toBe("Run stopped · exited with code 1");
    expect(phaseLine({ kind: "failed", detail: "" })).toBe("Run stopped");
    expect(isFailure({ kind: "setup-failed" })).toBe(true);
    expect(isFailure({ kind: "permission", detail: "x" })).toBe(false);
  });
});
