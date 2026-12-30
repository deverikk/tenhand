import { describe, expect, it } from "vitest";
import { NEW_COMMAND, type ListedCommand } from "./commandText";
import { listText, portText, startText } from "./replies";

const web: ListedCommand = {
  ...NEW_COMMAND,
  name: "Web app",
  command: "npm run dev",
  folder: "web",
  allowed: true,
  was: null,
};

it("lists each command with its state, address and whether it is allowed", () => {
  const ready = { phase: "ready" as const, address: "http://localhost:5174/" };
  const text = listText([web, { ...web, name: "Tests", folder: "", allowed: false }], (name) =>
    name === "Web app" ? ready : null,
  );
  expect(text.split("\n")).toEqual([
    "- Web app: ready at http://localhost:5174/. Runs: npm run dev · in web",
    "- Tests: not started. Runs: npm run dev. The user hasn't allowed it yet, so starting it asks them",
  ]);
  expect(listText([], () => null)).toMatch(/No commands are saved/);
});

describe("a taken port", () => {
  it("names who has it and the free one", () => {
    const text = portText({ port: 5174, command: web, free: 5176 }, "“Web app” in the session “Fix sorting”");
    expect(text).toContain("Port 5174 is taken by “Web app” in the session “Fix sorting”");
    expect(text).toContain("Port 5176 is free");
  });

  it("offers no other for a command that always uses one", () => {
    const text = portText({ port: 3000, command: web, free: null }, null);
    expect(text).toContain("another program");
    expect(text).not.toContain("is free");
  });
});

it("says what became of a start", () => {
  const say = (phase: Parameters<typeof startText>[1]["phase"], address: string | null = null, output = "") =>
    startText("Web app", { phase, address }, output);
  expect(say("ready", "http://localhost:5174/")).toContain("ready at http://localhost:5174/");
  expect(say("starting")).toContain("doesn't answer yet");
  expect(say("running")).toContain("is running");
  expect(say("failed", null, "Error: no")).toContain("Error: no");
  expect(say("failed")).toContain("command_output");
  expect(say("done")).toBe("“Web app” finished.");
});
