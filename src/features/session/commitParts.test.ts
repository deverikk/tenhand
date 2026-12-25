import { describe, expect, it } from "vitest";
import {
  firstChoice,
  nextChoice,
  pathsToCommit,
  tickedKeys,
  tickState,
  withTicks,
  type Choice,
  type PendingFile,
} from "./commitFiles";
import {
  canPick,
  countsOf,
  foundParts,
  going,
  lookAgain,
  movedFiles,
  onlyEndings,
  partsToCommit,
  pickedText,
  placeOf,
  rowsOf,
  splitChange,
  wholeText,
  withChange,
  type FileParts,
  type Part,
} from "./commitParts";

const file = (path: string, more: Partial<PendingFile> = {}): PendingFile => ({
  path,
  oldPath: null,
  status: "M",
  added: 5,
  removed: 5,
  stamp: "1",
  older: false,
  ...more,
});
const part = (line: number, before: string, after: string, more: Partial<Part> = {}): Part => ({
  line,
  heading: "",
  between: null,
  removed: [before],
  added: [after],
  ...more,
});
const three: FileParts = { seen: "1", parts: [part(1, "a", "A"), part(20, "b", "B"), part(40, "c", "C")] };
const close: FileParts = {
  seen: "2",
  parts: [part(1, "a", "A"), part(3, "b", "B", { between: ["same"] }), part(40, "c", "C")],
};

const opened = (found: FileParts) => foundParts(firstChoice([file("a.ts"), file("b.ts")], new Set()), "a.ts", found);
const picksIn = (choice: Choice) => choice.parts.get("a.ts")!;
const without = (choice: Choice, index: number) => withChange(choice, "a.ts", picksIn(choice).changes[index], false);
const onAt = (choice: Choice) => [...picksIn(choice).on].flatMap((change) => change.at).sort();

describe("picking changes in a file", () => {
  it("starts with every change as the file was", () => {
    const choice = opened(three);
    expect(picksIn(choice).on.size).toBe(3);
    expect([partsToCommit(choice), tickState(["a.ts"], choice)]).toEqual([[], "true"]);
    const off = foundParts(firstChoice([file("a.ts", { older: true })], new Set()), "a.ts", three);
    expect(picksIn(off).on.size).toBe(0);
  });

  it("ticks the file partly, and as a whole again", () => {
    const some = without(opened(three), 1);
    expect(tickState(["a.ts"], some)).toBe("mixed");
    expect(pickedText(picksIn(some))).toBe("2 of 3 changes");
    expect(partsToCommit(some)).toEqual([{ path: "a.ts", seen: "1", parts: [0, 2] }]);
    expect(pathsToCommit(some)).toEqual(["a.ts", "b.ts"]);
    expect(going(some)).toEqual({ whole: 1, changes: 2, left: 1, leftIn: ["a.ts"] });
    expect(countsOf(file("a.ts"), picksIn(some))).toEqual({ added: 2, removed: 2 });
    expect(tickedKeys(some)).not.toEqual(tickedKeys(opened(three)));

    expect(partsToCommit(withTicks(some, ["a.ts"], true))).toEqual([]);
    const none = without(without(some, 0), 2);
    expect([...none.ticked]).toEqual(["b.ts"]);
    expect(going(none).changes).toBe(0);
  });

  it("shows changes close together as one until they are split", () => {
    const choice = opened(close);
    const [first] = picksIn(choice).changes;
    expect(picksIn(choice).changes.map((change) => change.at)).toEqual([[0, 1], [2]]);
    expect(rowsOf(close, first).map((row) => row.text)).toEqual(["a", "A", "same", "b", "B"]);
    const split = splitChange(choice, "a.ts", first);
    expect(picksIn(split).changes.map((change) => change.at)).toEqual([[0], [1], [2]]);
    expect(onAt(split)).toEqual([0, 1, 2]);
    expect(partsToCommit(without(split, 1))[0].parts).toEqual([0, 2]);
  });

  it("holds a file that changed until the person looks again", () => {
    const some = without(opened(three), 1);
    expect(foundParts(some, "a.ts", { ...three })).toBe(some);
    const now: FileParts = { seen: "9", parts: [part(1, "a", "A"), part(21, "b", "B"), part(41, "c", "CC")] };
    const waiting = foundParts(some, "a.ts", now);
    expect(movedFiles(waiting)).toEqual(["a.ts"]);
    expect(partsToCommit(waiting)).toEqual(partsToCommit(some));
    expect(foundParts(waiting, "a.ts", { ...now })).toBe(waiting);
    expect(movedFiles(foundParts(waiting, "a.ts", three))).toEqual([]);

    const fresh = lookAgain(waiting);
    expect(movedFiles(fresh)).toEqual([]);
    expect(partsToCommit(fresh)).toEqual([{ path: "a.ts", seen: "9", parts: [0] }]);
  });

  it("splits a change again when only some of its lines were ticked", () => {
    const some = without(opened(three), 1);
    const fresh = lookAgain(foundParts(some, "a.ts", close));
    expect(picksIn(fresh).changes.map((change) => change.at)).toEqual([[0], [1], [2]]);
    expect(onAt(fresh)).toEqual([0, 2]);
  });

  it("drops the tick when the same lines are there more often than before", () => {
    const some = without(opened(three), 1);
    const twice = { seen: "9", parts: [part(1, "a", "A"), part(10, "a", "A"), part(40, "c", "C")] };
    expect(onAt(lookAgain(foundParts(some, "a.ts", twice)))).toEqual([2]);
  });

  it("unticks a file whose picked changes are gone", () => {
    const some = without(opened(three), 1);
    const other = lookAgain(foundParts(some, "a.ts", { seen: "9", parts: [part(1, "x", "y")] }));
    const whole = lookAgain(foundParts(some, "a.ts", null));
    expect([[...other.ticked], [...whole.ticked]]).toEqual([["b.ts"], ["b.ts"]]);
    expect(whole.parts.get("a.ts")).toBeNull();
  });

  it("takes in new changes of a file that is ticked whole, and keeps picks while other files change", () => {
    const more = { seen: "9", parts: [...three.parts, part(60, "d", "D")] };
    expect(picksIn(foundParts(opened(three), "a.ts", more)).on.size).toBe(4);
    const some = without(opened(three), 1);
    const next = nextChoice(some, [file("a.ts", { stamp: "2" }), file("late.ts")]);
    expect(partsToCommit(next)).toEqual(partsToCommit(some));
    expect(nextChoice(some, [file("b.ts")]).parts.size).toBe(0);
  });

  it("names the place of a change", () => {
    const at = (one: Part) => placeOf({ seen: "", parts: [one] }, { at: [0] });
    expect(at(part(12, "import { a } from './a'", "import { b } from './b'"))).toBe("Line 12, imports");
    expect(at(part(48, "  x", "  y", { heading: "export function render(props: Props) {" }))).toBe("Line 48, render()");
    expect(at(part(48, "  x", "  y", { heading: "export const save = async () => {" }))).toBe("Line 48, save");
    expect(at(part(48, "  x", "  y", { heading: "pub(crate) fn look(root: &Path) -> bool {" }))).toBe(
      "Line 48, look()",
    );
    expect(at(part(48, "  x", "  y", { heading: "class Row {" }))).toBe("Line 48, Row");
    expect(at(part(71, "function a() {", "function b() {", { heading: "function z() {" }))).toBe("Line 71, a()");
    expect(at(part(90, "}", "};", { heading: "function z() {" }))).toBe("Line 90");
    expect(at(part(3, "x", "y"))).toBe("Line 3");
  });

  it("tells which files only go in whole", () => {
    expect(canPick(file("a.ts"))).toBe(true);
    expect(["A", "D", "R"].some((status) => canPick(file("a", { status: status as PendingFile["status"] })))).toBe(
      false,
    );
    expect(canPick(file("a.png", { added: null }))).toBe(false);
    expect(wholeText(file("a.PNG", { added: null }))).toBe("Picture, whole file only");
    expect(wholeText(file("a.bin", { added: null }))).toBe("Not text, whole file only");
    expect(wholeText(file("a.ts"))).toBeNull();
  });

  it("notices when only the line ending differs", () => {
    const same = { seen: "", parts: [part(1, "a", "a")] };
    expect(onlyEndings(same, { at: [0] })).toBe(true);
    expect(onlyEndings(three, { at: [0] })).toBe(false);
  });
});
