import { describe, expect, it } from "vitest";
import type { ReviewComment } from "../session/comments";
import { noteBeingRead, noteFor, offersStartOver, roundOf, savedNotes, sendBackMessage, taskWithNotes } from "./notes";

const comment = (id: number, body: string): ReviewComment => ({
  id,
  sessionId: "s",
  file: "src/pdf.ts",
  side: "new",
  line: 4,
  endLine: 4,
  snippet: "load()",
  body,
  status: "pending",
  reply: null,
  createdAt: 0,
});
const cardWith = (...notes: { text: string; comments: string[] }[]) => ({ notes: JSON.stringify(notes) });
const note = (text: string) => ({ text, comments: [] });

describe("rounds", () => {
  it("counts each time a card was sent back", () => {
    expect(roundOf({ notes: null })).toBe(1);
    expect(roundOf(cardWith(note("a")))).toBe(2);
    expect(offersStartOver(cardWith(note("a")))).toBe(false);
    expect(offersStartOver(cardWith(note("a"), note("b")))).toBe(true);
  });

  it("reads past notes it doesn't know", () => {
    expect(savedNotes({ notes: "{" })).toEqual([]);
    expect(savedNotes({ notes: '[1, {"text": "a", "comments": []}]' })).toEqual([note("a")]);
  });
});

describe("sending back", () => {
  it("puts the note before the comments, and either can be left out", () => {
    expect(sendBackMessage(" Load the fonts once. ", [])).toBe("Load the fonts once.");
    const both = sendBackMessage("Load the fonts once.", [comment(12, "Slow")]);
    expect(both).toMatch(/^Load the fonts once\.\n\nI reviewed your changes and left a comment/);
    expect(sendBackMessage("", [comment(12, "Slow")])).toContain("[#12] src/pdf.ts, line 4");
  });

  it("shows the note only while the agent reads that one", () => {
    const card = cardWith(note("Load the fonts once."));
    expect(noteBeingRead(card, "Load the fonts once.")).toBe("Load the fonts once.");
    expect(noteBeingRead(card, "Something you typed later")).toBeNull();
    expect(noteBeingRead(card, null)).toBeNull();
    const comments = [comment(1, "Slow"), comment(2, "Name it")];
    expect(noteBeingRead(cardWith(noteFor("", comments)), sendBackMessage("", comments))).toBe(
      "2 comments on the changes",
    );
  });
});

describe("taskWithNotes", () => {
  it("adds every note and comment under the task", () => {
    const notes = [noteFor("Load the fonts once.\nThey are slow.", []), noteFor("", [comment(1, "Name it")])];
    expect(taskWithNotes("Export a PDF", notes)).toBe(
      "Export a PDF\n\nAn earlier try was sent back with these notes:\n- Load the fonts once.\n  They are slow.\n- src/pdf.ts: Name it",
    );
  });

  it("keeps one list when a task is started over again", () => {
    const once = taskWithNotes("Export a PDF", [note("a")]);
    expect(taskWithNotes(once, [note("b")])).toBe(`${once}\n- b`);
    expect(taskWithNotes(once, [])).toBe(once);
  });
});
