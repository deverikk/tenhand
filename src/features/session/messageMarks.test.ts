import { describe, expect, it } from "vitest";
import { changeBetween, moveMarks, tidyMarks, type Mark } from "./messageMarks";

const mark = (start: number, end: number): Mark => ({
  owner: "acme.spelling",
  start,
  end,
  kind: "spelling",
  tip: "",
  choices: [],
  actions: [],
});
const places = (marks: Mark[]) => marks.map(({ start, end }) => [start, end]);

describe("marks in the message box", () => {
  it("finds what changed between two texts", () => {
    expect(changeBetween("a word", "a new word")).toEqual({ start: 2, removed: 0, added: 4 });
    expect(changeBetween("aaa", "aa")).toEqual({ start: 2, removed: 1, added: 0 });
    expect(changeBetween("same", "same")).toEqual({ start: 4, removed: 0, added: 0 });
  });

  it("stay on their words while you type elsewhere", () => {
    const text = "I recieve teh mail";
    const marks = [mark(2, 9), mark(10, 13)];
    expect(places(moveMarks(marks, text, `Now ${text}`))).toEqual([
      [6, 13],
      [14, 17],
    ]);
    expect(places(moveMarks(marks, text, `${text} today`))).toEqual(places(marks));
  });

  it("go once you change their word", () => {
    const text = "I recieve teh mail";
    expect(places(moveMarks([mark(2, 9), mark(10, 13)], text, "I receive teh mail"))).toEqual([[10, 13]]);
    expect(places(moveMarks([mark(2, 9)], text, "I recieved teh mail"))).toEqual([]);
    expect(places(moveMarks([mark(2, 9)], text, ""))).toEqual([]);
  });

  it("never lie over each other or outside the text", () => {
    expect(places(tidyMarks([mark(5, 8), mark(0, 3), mark(2, 6), mark(9, 40), mark(4, 4)], 12))).toEqual([
      [0, 3],
      [5, 8],
    ]);
  });
});
