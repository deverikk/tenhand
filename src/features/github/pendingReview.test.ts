import { describe, expect, it, vi } from "vitest";

const stored = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => stored.set(key, value),
});

const { addPending, cantSubmit, editPending, pendingComments, removePending, removeSent, sendsLine } =
  await import("./pendingReview");

const target = { side: "new" as const, line: 23, endLine: 24, snippet: "const actions" };

describe("pending review comments", () => {
  it("keeps line comments per pull request until the review goes out", () => {
    addPending(
      "deverikk/tenhand",
      116,
      "src/toast.ts",
      { ...target, file: "src/toast.ts" } as typeof target,
      " Swap them. ",
    );
    addPending("deverikk/tenhand", 116, "src/toast.ts", { ...target, line: 40, endLine: 40 }, "Say expired.");
    addPending("deverikk/tenhand", 117, "lib.rs", target, "Other pull.");
    const [first, second] = pendingComments("deverikk/tenhand", 116);
    expect(first).toEqual({
      id: first.id,
      path: "src/toast.ts",
      side: "new",
      line: 23,
      endLine: 24,
      snippet: "const actions",
      body: "Swap them.",
    });
    expect(second.id).toBeGreaterThan(first.id);

    editPending("deverikk/tenhand", 116, first.id, "Swap the buttons.");
    removePending("deverikk/tenhand", 116, second.id);
    expect(pendingComments("deverikk/tenhand", 116).map((comment) => comment.body)).toEqual(["Swap the buttons."]);

    addPending("deverikk/tenhand", 116, "src/tray.ts", target, "Not yet.", 9);
    removeSent("deverikk/tenhand", 116, [pendingComments("deverikk/tenhand", 116)[0]]);
    const [left] = pendingComments("deverikk/tenhand", 116);
    expect([left.body, left.finding]).toEqual(["Not yet.", 9]);
    removeSent("deverikk/tenhand", 116, [left]);
    expect(pendingComments("deverikk/tenhand", 116)).toEqual([]);
    expect(Object.keys(JSON.parse(stored.get("tenhand.github.pendingReview")!))).toEqual(["deverikk/tenhand#117"]);
  });

  it("says when a review can't go out yet", () => {
    expect(cantSubmit("request", " ", 2)).toBe("Say what should change.");
    expect(cantSubmit("comment", "", 0)).toBe("Write a comment first.");
    expect(cantSubmit("comment", "", 1)).toBeNull();
    expect(cantSubmit("approve", "", 0)).toBeNull();
    expect(sendsLine(3)).toBe("Sends 3 pending comments.");
    expect(sendsLine(1)).toBe("Sends 1 pending comment.");
  });
});
