import { describe, expect, it } from "vitest";
import { columnForSession, landsIn } from "./moveSession";

const ended = (outcome: "completed" | "stopped" | "failed" | null, limitReached = false) => ({ outcome, limitReached });

describe("columnForSession", () => {
  it("goes by what the session does now over how it last ended", () => {
    expect(columnForSession({ kind: "running" }, ended("completed"))).toBe("running");
    expect(columnForSession({ kind: "permission", detail: "" }, ended("completed"))).toBe("needs-you");
  });

  it("sends only a clean finish to Review when the session isn't open", () => {
    expect(columnForSession(null, ended("completed"))).toBe("review");
    expect(columnForSession(null, ended("completed", true))).toBe("needs-you");
    expect(columnForSession(null, ended("failed"))).toBe("needs-you");
    expect(columnForSession(null, ended(null))).toBe("needs-you");
  });
});

it("keeps finished work in Running until its checks are done", () => {
  expect(landsIn("review")).toBe("running");
  expect(landsIn("needs-you")).toBe("needs-you");
});
