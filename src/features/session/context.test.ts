import { describe, expect, it } from "vitest";
import {
  adjusted,
  agoText,
  contextGroups,
  modelNote,
  percentOf,
  roomText,
  shortenedIn,
  shortenedText,
  tokensText,
} from "./context";
import { newTurn, type Compacted } from "./messages";
import type { ContextReading } from "./protocol";

const reading = (fields: Partial<ContextReading> = {}): ContextReading => ({
  model: "claude-opus-5-6",
  used: 189_600,
  max: 400_000,
  shortensAt: 367_000,
  conversation: { work: 96_400, replies: 38_100, files: 0, messages: 4200 },
  connectors: [
    { name: "claude.ai Linear", tokens: 30_400 },
    { name: "github", tokens: 8100 },
  ],
  builtIn: 4100,
  instructions: 12_600,
  memory: [
    { path: "C:\\work\\CLAUDE.md", type: "Project", tokens: 5200 },
    { path: "C:\\notes\\MEMORY.md", type: "AutoMem", tokens: 2200 },
  ],
  servers: [],
  ...fields,
});

const shortenedAt = (at: number | null, after: number | null = 58_000): Compacted => ({
  kind: "compacted",
  id: "b1",
  before: 341_000,
  after,
  ms: null,
  at,
});

describe("percentOf", () => {
  it("never calls a started conversation empty, or more than full", () => {
    expect([percentOf(189_600, 400_000), percentOf(10, 400_000), percentOf(0, 400_000)]).toEqual([47, 1, 0]);
    expect([percentOf(500, 400), percentOf(5, 0)]).toEqual([100, 0]);
  });
});

describe("tokensText", () => {
  it("keeps one decimal where it says something", () => {
    expect([820, 4200, 189_600, 400_000, 999_990, 1_200_000].map(tokensText)).toEqual([
      "820",
      "4.2k",
      "189.6k",
      "400k",
      "1M",
      "1.2M",
    ]);
  });
});

describe("contextGroups", () => {
  it("lists four groups, and leaves out parts that take nothing", () => {
    const groups = contextGroups(reading(), new Set());
    expect(groups.map(({ name, tokens }) => [name, tokens])).toEqual([
      ["This conversation", 138_700],
      ["Tools and connectors", 42_600],
      ["Claude's own instructions", 12_600],
      ["Your project's instructions", 7400],
    ]);
    expect(groups[0].parts.map(({ name }) => name)).not.toContain("Pictures and files you added");
    expect(groups[3].parts).toEqual([
      { name: "CLAUDE.md", tokens: 5200 },
      { name: "Memory", tokens: 2200 },
    ]);
  });

  it("points out a connector that takes over 5% and wasn't used", () => {
    const unused = (tools: string[]) =>
      contextGroups(reading(), new Set(tools))[1].parts.flatMap(({ name, unused }) => (unused ? [name] : []));
    expect(unused(["Read"])).toEqual(["Linear"]);
    expect(unused(["mcp__claude_ai_Linear__list_issues"])).toEqual([]);
  });
});

describe("adjusted", () => {
  it("leaves out connectors that were turned off, and keeps the reserve for another window", () => {
    const next = adjusted(reading(), ["claude.ai Linear"], 200_000);
    expect([next.used, next.max, next.shortensAt]).toEqual([159_200, 200_000, 167_000]);
    expect(next.connectors).toEqual([{ name: "github", tokens: 8100 }]);
  });
});

describe("roomText", () => {
  it("says what is left and what happens then", () => {
    expect(roomText(reading())).toBe(
      "Room for about 177k more. At the mark, Claude shortens the conversation by itself.",
    );
    expect(roomText(reading({ shortensAt: null }))).toBe("Room for about 210k more.");
    expect(roomText(reading({ used: 380_000 }))).toMatch(/with your next message/);
  });
});

describe("modelNote", () => {
  it("only speaks up about models that hold less", () => {
    expect(modelNote(189_600, 400_000, 200_000)).toBe("This conversation would fill 95%");
    expect(modelNote(231_000, 400_000, 200_000)).toBe("This conversation is too long for it");
    expect(modelNote(189_600, 400_000, 1_000_000)).toBeNull();
    expect(modelNote(189_600, 400_000, undefined)).toBeNull();
  });
});

describe("shortened", () => {
  const HOUR = 3_600_000;

  it("finds the last time and counts the others", () => {
    const turns = [newTurn("a"), newTurn("b")];
    expect(shortenedIn(turns)).toBeNull();
    turns[0].items.push(shortenedAt(1), shortenedAt(2));
    turns[1].items.push(shortenedAt(3));
    expect(shortenedIn(turns)).toMatchObject({ times: 3, turnId: turns[1].id, last: { at: 3 } });
  });

  it("says when and by how much", () => {
    const text = (times: number, last: Compacted) => shortenedText({ times, last, turnId: "t" }, 2 * HOUR);
    expect(text(1, shortenedAt(0))).toBe("Shortened 2 hours ago · 341k became 58k");
    expect(text(3, shortenedAt(0))).toBe("Shortened 3 times, last 2 hours ago");
    expect(text(1, shortenedAt(null, null))).toBe("Shortened");
  });

  it("counts minutes, hours and days", () => {
    expect([0, 60_000, HOUR, 50 * HOUR].map((elapsed) => agoText(0, elapsed))).toEqual([
      "just now",
      "1 minute ago",
      "1 hour ago",
      "2 days ago",
    ]);
  });
});
