import { describe, expect, it } from "vitest";
import { closingStep, isWorking, parseClosing, trayToast, workingTitle } from "./closing";

describe("closingStep", () => {
  it("asks only while something works", () => {
    expect(closingStep("window", "ask", 2)).toBe("ask");
    expect(closingStep("window", "ask", 0)).toBe("quit");
  });

  it("follows a standing choice", () => {
    expect(closingStep("window", "tray", 2)).toBe("tray");
    expect(closingStep("window", "tray", 0)).toBe("tray");
    expect(closingStep("window", "quit", 2)).toBe("quit");
  });

  it("can always quit from the tray, and asks first while agents work", () => {
    expect(closingStep("tray", "tray", 0)).toBe("quit");
    expect(closingStep("tray", "tray", 1)).toBe("ask");
    expect(closingStep("tray", "quit", 1)).toBe("quit");
  });
});

describe("isWorking", () => {
  it("counts an agent waiting on you, as quitting stops it too", () => {
    expect(isWorking({ kind: "running" })).toBe(true);
    expect(isWorking({ kind: "starting" })).toBe(true);
    expect(isWorking({ kind: "permission", detail: "" })).toBe(true);
    expect(isWorking({ kind: "done" })).toBe(false);
    expect(isWorking({ kind: "running", sleeping: true })).toBe(false);
    expect(isWorking({ kind: "setup-failed", how: "failed" })).toBe(false);
    expect(isWorking(null)).toBe(false);
  });
});

describe("parseClosing", () => {
  it("falls back to asking", () => {
    expect(parseClosing(null)).toEqual({ onClose: "ask", trayExplained: false });
    expect(parseClosing("{broken")).toEqual({ onClose: "ask", trayExplained: false });
    expect(parseClosing('{"onClose":"never","trayExplained":true}')).toEqual({ onClose: "ask", trayExplained: true });
    expect(parseClosing('{"onClose":"quit"}').onClose).toBe("quit");
  });
});

it("counts agents in words", () => {
  expect(workingTitle(1)).toBe("1 agent is still working");
  expect(workingTitle(2)).toBe("2 agents are still working");
  expect(trayToast(2)).toBe("2 agents are working. Find it by the clock.");
  expect(trayToast(0)).toBe("Find it by the clock.");
});
