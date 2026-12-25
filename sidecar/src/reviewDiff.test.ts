import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ReviewFile } from "./protocol.ts";
import { numbered, parsePatch, placeIn } from "./reviewDiff.ts";

const PATCH = [
  "diff --git a/src/a.ts b/src/a.ts",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -10,4 +10,5 @@ function find() {",
  " const rows = all();",
  "-return rows[0];",
  "+const first = rows[0];",
  "+return first.id;",
  " }",
  " ",
  "@@ -40 +41,2 @@",
  "--- a comment in SQL",
  "+++i;",
  "+}\r",
  "\\ No newline at end of file",
].join("\n");

const file: ReviewFile = { path: "src/a.ts", status: "M", patch: PATCH };
const place = (wanted: Partial<Parameters<typeof placeIn>[1]>) =>
  placeIn([file], { file: "src/a.ts", line: 11, code: "", ...wanted });

describe("parsePatch", () => {
  it("numbers the lines of both sides, hunk by hunk", () => {
    const [first, second] = parsePatch(PATCH);
    assert.deepEqual(
      first.map((row) => [row.kind, row.old, row.new]),
      [
        ["same", 10, 10],
        ["removed", 11, null],
        ["added", null, 11],
        ["added", null, 12],
        ["same", 12, 13],
        ["same", 13, 14],
      ],
    );
    assert.deepEqual(
      second.map((row) => [row.kind, row.old, row.new, row.text]),
      [
        ["removed", 40, null, "-- a comment in SQL"],
        ["added", null, 41, "++i;"],
        ["added", null, 42, "}"],
      ],
    );
  });

  it("finds nothing in a file that was only renamed", () => {
    const patch = "diff --git a/a.ts b/b.ts\nsimilarity index 100%\nrename from a.ts\nrename to b.ts\n";
    assert.deepEqual(parsePatch(patch), []);
    assert.equal(
      numbered({ path: "b.ts", oldPath: "a.ts", status: "R", patch }),
      "=== b.ts (renamed from a.ts) ===\n(no lines changed)",
    );
  });
});

it("writes out both line numbers", () => {
  const lines = numbered(file).split("\n");
  assert.equal(lines[0], "=== src/a.ts (changed) ===");
  assert.equal(lines[2], "   11       - return rows[0];");
  assert.equal(lines[3], "         11 + const first = rows[0];");
});

describe("placeIn", () => {
  it("takes a line that has the code it quotes", () => {
    assert.deepEqual(place({ line: 12, code: "return first.id;" }), {
      file: "src/a.ts",
      side: "new",
      line: 12,
      endLine: 12,
      snippet: "return first.id;",
    });
  });

  it("goes by the code when the number is off, and keeps the length", () => {
    const found = place({ line: 30, endLine: 31, code: "  const first = rows[0];" });
    assert.deepEqual([found?.line, found?.endLine], [11, 12]);
    assert.equal(found?.snippet, "const first = rows[0];\nreturn first.id;");
  });

  it("finds a removed line whatever side was named", () => {
    assert.deepEqual([place({ code: "return rows[0];" })?.side, place({ code: "return rows[0];" })?.line], ["old", 11]);
    assert.equal(place({ side: "old", code: "return rows[0];" })?.side, "old");
  });

  it("chooses the nearest of equal lines", () => {
    assert.equal(place({ line: 13, code: "}" })?.line, 13);
    assert.equal(place({ line: 60, code: "}" })?.line, 42);
  });

  it("never ends past the changes it starts in", () => {
    assert.equal(place({ line: 12, endLine: 400, code: "return first.id;" })?.endLine, 14);
  });

  it("refuses code and files that aren't in the changes", () => {
    assert.equal(place({ line: 11, code: "const other = 1;" }), null);
    assert.equal(place({ line: 11, code: "" }), null);
    assert.equal(placeIn([file], { file: "src/b.ts", line: 11, code: "}" }), null);
  });

  it("reads paths written the Windows way", () => {
    assert.equal(place({ file: ".\\src\\a.ts", line: 13, code: "}" })?.file, "src/a.ts");
  });
});
