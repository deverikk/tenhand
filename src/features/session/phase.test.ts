import { describe, expect, it } from "vitest";
import { createRuns } from "./runs";
import { sessionPhase } from "./phase";

describe("sessionPhase", () => {
  it("follows a turn from start to finish", () => {
    const runs = createRuns();
    expect(sessionPhase(runs.get("a"))).toBeNull();
    runs.begin("a", "Add a tray icon", "C:/app");
    expect(sessionPhase(runs.get("a"))).toEqual({ kind: "starting" });
    runs.fail("a", "exited with code 1");
    expect(sessionPhase(runs.get("a"))).toEqual({ kind: "failed", detail: "exited with code 1" });
  });
});
