import { describe, expect, it } from "vitest";
import { firstLine, initial, openByFile, personName, placedThreads, threadSummary, type ReviewThread } from "./threads";

const thread = (changes: Partial<ReviewThread> = {}): ReviewThread => ({
  id: "T1",
  path: "src/toast.ts",
  side: "new",
  line: 23,
  startLine: 1,
  code: null,
  outdated: false,
  resolved: false,
  resolvedBy: null,
  canReply: true,
  canResolve: true,
  canUnresolve: false,
  comments: [{ id: "1", author: "mira", credit: null, body: "Swap these", createdAt: "" }],
  ...changes,
});

describe("review threads", () => {
  it("counts open threads per file and sums them up", () => {
    const threads = [
      thread(),
      thread({ id: "T2", line: 48 }),
      thread({ id: "T3", resolved: true }),
      thread({ id: "T4", path: "src/lib.rs" }),
    ];
    expect([...openByFile(threads)]).toEqual([
      ["src/toast.ts", 2],
      ["src/lib.rs", 1],
    ]);
    expect(threadSummary(threads)).toBe("1 resolved, 3 open threads");
    expect(threadSummary([thread()])).toBe("1 open thread");
    expect(threadSummary([thread({ resolved: true })])).toBe("1 resolved thread");
    expect(threadSummary([])).toBe("");
  });

  it("places one file's threads for the diff", () => {
    const placed = placedThreads([thread(), thread({ id: "T2", path: "x", side: "old", line: 4 })], "src/toast.ts");
    expect(placed).toEqual([{ kind: "external", key: "T1", side: "new", line: 23, version: "false:1", order: 0 }]);
  });

  it("calls your own comments yours", () => {
    expect(personName("deverikk", "deverikk")).toBe("You");
    expect(personName("mira", "deverikk")).toBe("mira");
    expect(initial("mira")).toBe("M");
  });

  it("previews a comment on one line without Markdown", () => {
    expect(firstLine("\nDeny should come before **Open**, see [docs](https://x).\nMore")).toBe(
      "Deny should come before Open, see docs.",
    );
    expect(firstLine("> `quoted` _text_")).toBe("quoted text");
    expect(firstLine("Rename snake_case_name to x")).toBe("Rename snake_case_name to x");
    expect(firstLine("## Heading ~~gone~~")).toBe("Heading gone");
  });
});
