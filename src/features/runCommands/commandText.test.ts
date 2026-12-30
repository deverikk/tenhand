import { describe, expect, it } from "vitest";
import {
  expectedAddress,
  fixedPort,
  lasted,
  lastLine,
  lineText,
  matching,
  needsPort,
  NEW_COMMAND,
  runTitle,
  stoppedText,
  takenPort,
} from "./commandText";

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

describe("where a command answers", () => {
  const web = { ...NEW_COMMAND, name: "Web", command: "npm run dev", preview: true };

  it("is what it printed, or the port it was given", () => {
    expect(expectedAddress(web, null, 5174)).toEqual({ port: 5174, url: "http://localhost:5174/" });
    expect(expectedAddress(web, "http://localhost:4000/a", 5174)?.port).toBe(4000);
    expect(expectedAddress({ ...web, preview: false }, null, 5174)).toBeNull();
    expect(expectedAddress(null, "http://localhost:4000/", null)?.port).toBe(4000);
  });

  it("is its own port or address when it has one", () => {
    const fixed = { ...web, port: 3000 };
    expect(expectedAddress(fixed, null, 5174)?.url).toBe("http://localhost:3000/");
    expect(expectedAddress(fixed, "http://localhost:9229/", 5174)?.port).toBe(3000);
    expect(expectedAddress(fixed, "http://localhost:3000/app", 5174)?.url).toBe("http://localhost:3000/app");
    expect(expectedAddress({ ...web, url: "http://localhost:3000/x" }, null, null)).toEqual({
      port: 3000,
      url: "http://localhost:3000/x",
    });
  });

  it("never is an address elsewhere, and $PORT goes before a port", () => {
    expect(expectedAddress({ ...web, port: 3000, url: "https://example.com" }, null, null)?.url).toBe(
      "http://localhost:3000/",
    );
    expect(fixedPort({ ...web, url: "https://example.com" })).toBeNull();
    expect(fixedPort({ ...web, command: "vite --port $PORT", port: 3000 })).toBeNull();
  });
});

it("filters by name, line and port", () => {
  const all = [
    { ...NEW_COMMAND, name: "Orders", command: "npm run orders", port: 3001 },
    { ...NEW_COMMAND, name: "Web", command: "npm run dev", folder: "web" },
  ];
  expect(matching(all, "").length).toBe(2);
  expect(matching(all, "run ORDERS").map(({ name }) => name)).toEqual(["Orders"]);
  expect(matching(all, "3001").length).toBe(1);
  expect(matching(all, "nothing")).toEqual([]);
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
