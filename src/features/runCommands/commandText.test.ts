import { describe, expect, it } from "vitest";
import { lasted, lastLine, lineText, needsPort, runTitle, stoppedText, takenPort } from "./commandText";

it("titles commands for the palette", () => {
  expect(["Tests", "Dev server", "API", "e2e"].map(runTitle)).toEqual([
    "Run tests",
    "Run dev server",
    "Run API",
    "Run e2e",
  ]);
});

it("says how long and how it ended", () => {
  expect([0, 3400, 59_000, 60_000, 3_720_000].map(lasted)).toEqual(["0 s", "3 s", "59 s", "1 min", "1 h 2 min"]);
  expect(stoppedText(4000, 1)).toBe("stopped after 4 s, exit code 1");
  expect(stoppedText(4000, null)).toBe("stopped after 4 s");
});

it("shows the folder only when there is one", () => {
  expect(lineText({ command: "npm run dev", folder: "" })).toBe("npm run dev");
  expect(lineText({ command: "npm run dev", folder: "web" })).toBe("npm run dev · in web");
});

it("sees whether a command names its port", () => {
  expect(["vite --port $PORT", "x ${PORT}", "$PORTAL", "$env:PORT"].map(needsPort)).toEqual([true, true, false, false]);
});

describe("takenPort", () => {
  it("finds the port in the usual messages", () => {
    const messages = [
      "Error: listen EADDRINUSE: address already in use :::5174",
      "Error: listen EADDRINUSE: address already in use 127.0.0.1:5174",
      "Error: Port 5174 is already in use",
      "Port 5174 is in use, trying another one...",
      "bind: address already in use 0.0.0.0:5174",
    ];
    for (const message of messages) expect(takenPort(message), message).toBe(5174);
  });

  it("finds none in other output", () => {
    expect(takenPort("Local: http://localhost:5174/")).toBe(null);
    expect(takenPort("Error: Cannot find module 'x'")).toBe(null);
  });
});

it("takes the last line that says something", () => {
  expect(lastLine("Error: no\n  at a.ts:2\n\n}\n  \n")).toBe("at a.ts:2");
  expect(lastLine("\n")).toBe("");
});
