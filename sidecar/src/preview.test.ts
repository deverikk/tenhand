import { strict as assert } from "node:assert";
import { test } from "node:test";
import { askPreview, previewRequests, toResult } from "./preview.ts";
import type { PreviewRequest } from "./protocol.ts";

test("a preview request waits for the app's answer", async () => {
  const sent: PreviewRequest[] = [];
  const reply = askPreview((request) => sent.push(request), "s1", "click", { text: "Save" });
  assert.equal(sent.length, 1);
  assert.deepEqual(
    { ...sent[0], requestId: "" },
    { sessionId: "s1", requestId: "", action: "click", args: { text: "Save" } },
  );
  assert.equal(previewRequests.answer(sent[0].requestId, { text: "Clicked Save" }), true);
  assert.deepEqual(await reply, { text: "Clicked Save" });
  assert.equal(previewRequests.answer(sent[0].requestId, { text: "again" }), false);
});

test("stopping a session ends its open requests", async () => {
  const reply = askPreview(() => {}, "s2", "open", {});
  previewRequests.cancel("s2");
  assert.deepEqual(await reply, { error: "The session stopped." });
});

test("replies become tool results", () => {
  assert.deepEqual(toResult({ error: "No preview" }), {
    content: [{ type: "text", text: "No preview" }],
    isError: true,
  });
  assert.deepEqual(toResult({ image: "abc", text: "Shot" }).content, [
    { type: "image", data: "abc", mimeType: "image/png" },
    { type: "text", text: "Shot" },
  ]);
});
