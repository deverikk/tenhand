import { describe, expect, it, vi } from "vitest";
import type { ReviewThread } from "./threads";

const stored = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => stored.set(key, value),
});

const { draftReply, parseThreadReplies, rememberHandoff, setDraftReply, takeReplies, threadsMessage } =
  await import("./threadReplies");

const thread = (id: string, line: number, comments: [string, string][]): ReviewThread => ({
  id,
  path: "src/toast.ts",
  side: "new",
  line,
  startLine: 1,
  code: null,
  outdated: false,
  resolved: false,
  resolvedBy: null,
  canReply: true,
  canResolve: true,
  canUnresolve: false,
  comments: comments.map(([author, body], index) => ({
    id: `${id}${index}`,
    author,
    credit: null,
    body,
    createdAt: "",
  })),
});

describe("sending review threads to Claude", () => {
  it("writes one message with each thread and how to answer", () => {
    const message = threadsMessage({
      number: 113,
      title: "Toast actions",
      branch: "fix/toast-actions",
      tag: "x7q",
      viewer: "deverikk",
      threads: [
        thread("T1", 23, [
          ["mira", "Deny should come before Open.\nOr people hit it."],
          ["deverikk", "Agreed."],
        ]),
        thread("T2", 48, [["jonas", "Say the request expired."]]),
      ],
    });
    expect(message).toBe(
      [
        "Address 2 review threads on #113 (Toast actions) from mira and jonas:",
        "",
        "1. [#x7q.1] src/toast.ts, line 23 · mira",
        "   > Deny should come before Open.",
        "   > Or people hit it.",
        "   I replied:",
        "   > Agreed.",
        "",
        "2. [#x7q.2] src/toast.ts, line 48 · jonas",
        "   > Say the request expired.",
        "",
        "Work on fix/toast-actions and push your fixes. Don't reply on GitHub yourself: I'll read your replies and post them.",
        "When you're done, end your answer with one line per thread, written as a reply to the reviewer, like this:",
        "[#x7q.1] Swapped the order of the buttons in a3f9c21.",
      ].join("\n"),
    );
  });

  it("reads Claude's reply lines", () => {
    expect(
      parseThreadReplies("Done.\n\n- [#x7q.1] Swapped them.\n[#x7q.2] First\n[#x7q.2] Said so.\n[#12] other"),
    ).toEqual([
      { tag: "x7q", index: 1, text: "Swapped them." },
      { tag: "x7q", index: 2, text: "Said so." },
    ]);
  });

  it("turns replies into drafts on the threads they answer, once", () => {
    const tag = rememberHandoff("deverikk/tenhand", 113, ["T1", "T2"]);
    takeReplies(`All fixed.\n[#${tag}.1] Swapped them in a3f9c21.\n[#${tag}.3] No such thread.\n[#zzz.1] Not ours.`);
    expect(draftReply("deverikk/tenhand", 113, "T1")).toBe("Swapped them in a3f9c21.");
    expect(draftReply("deverikk/tenhand", 113, "T2")).toBeUndefined();

    takeReplies(`[#${tag}.2] Too late: this hand-off already landed.`);
    expect(draftReply("deverikk/tenhand", 113, "T2")).toBeUndefined();

    setDraftReply("deverikk/tenhand", 113, "T1", null);
    expect(draftReply("deverikk/tenhand", 113, "T1")).toBeUndefined();
    expect(JSON.parse(stored.get("tenhand.github.replyDrafts")!)).toEqual({});
  });
});
