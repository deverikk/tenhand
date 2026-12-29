import { describe, expect, it } from "vitest";
import { restartQuestion, updateRow } from "./updates";

describe("updateRow", () => {
  it("restarts only once an update is ready", () => {
    expect(updateRow({ state: "ready", version: "0.2.0" })).toEqual({
      note: "0.2.0 is ready to install",
      button: "Restart to update",
      restarts: true,
    });
    for (const state of ["idle", "checking", "latest"] as const) expect(updateRow({ state }).restarts).toBeFalsy();
    expect(updateRow({ state: "downloading", version: "0.2.0" }).restarts).toBeFalsy();
  });

  it("can't be pressed while it looks for an update or downloads one", () => {
    expect(updateRow({ state: "checking" }).busy).toBe(true);
    expect(updateRow({ state: "downloading", version: "0.2.0" }).busy).toBe(true);
    expect(updateRow({ state: "failed", message: "No connection" })).toEqual({
      note: "No connection",
      button: "Try again",
    });
  });
});

describe("restartQuestion", () => {
  it("counts the agents that would stop", () => {
    expect(restartQuestion(1).title).toBe("1 agent is still working");
    expect(restartQuestion(3).title).toBe("3 agents are still working");
  });
});
