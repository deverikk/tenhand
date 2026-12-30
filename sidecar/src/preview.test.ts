import { strict as assert } from "node:assert";
import { test } from "node:test";
import { askPreview, PREVIEW_TOOLS, previewRequests, toResult, usePreview } from "./preview.ts";
import type { PermissionReply, PreviewAsk, PreviewGrant, PreviewReply, PreviewRequest } from "./protocol.ts";
import type { OwnAsk } from "./terminals.ts";

test("a preview request waits for the app's answer", async () => {
  const sent: PreviewRequest[] = [];
  const asked = { action: "click" as const, args: { text: "Save" }, mode: "default" as const, granted: [] };
  const reply = askPreview((request) => sent.push(request), "s1", asked);
  assert.equal(sent.length, 1);
  assert.deepEqual({ ...sent[0], requestId: "" }, { sessionId: "s1", requestId: "", ...asked });
  assert.equal(previewRequests.answer(sent[0].requestId, { text: "Clicked Save" }), true);
  assert.deepEqual(await reply, { text: "Clicked Save" });
  assert.equal(previewRequests.answer(sent[0].requestId, { text: "again" }), false);
});

test("stopping a session ends its open requests", async () => {
  const reply = askPreview(() => {}, "s2", { action: "open", args: {}, mode: "default", granted: [] });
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

const SHOP = "https://shop.test";
const YES: PermissionReply = { decision: "allow" };

async function use(asks: PreviewAsk[], answers: (PermissionReply | null)[], args: Record<string, unknown> = {}) {
  const granted: PreviewGrant[][] = [];
  const cards: OwnAsk[] = [];
  const replies: PreviewReply[] = [...asks.map((ask) => ({ ask })), { text: "Did it" }];
  const result = await usePreview(
    "eval",
    args,
    async (now) => {
      granted.push(now);
      return replies[granted.length - 1] ?? { ask: asks[0] };
    },
    async (card) => {
      cards.push(card);
      return answers[cards.length - 1];
    },
  );
  return { result, granted, cards };
}

test("Claude Code never asks about the preview's own tools", () => {
  assert.equal(PREVIEW_TOOLS.length, 13);
  assert.ok(PREVIEW_TOOLS.includes("mcp__tenhand__preview_eval"));
});

test("asks for the site, then for the script, and shows all of it", async () => {
  const site = { kind: "site", origin: SHOP } as const;
  const script = { kind: "script", origin: SHOP } as const;
  const expression = "document.title;\n".repeat(300);
  const { result, granted, cards } = await use([site, script], [{ ...YES, always: true }, YES], { expression });
  assert.deepEqual(result, toResult({ text: "Did it" }));
  assert.deepEqual(granted, [[], [{ ...site, project: true }], [script]]);
  assert.equal(cards[0].title, "Let Claude use shop.test?");
  assert.deepEqual([cards[1].title, cards[1].input], ["Run a script on shop.test?", { script: expression }]);
});

test("a site is only for the session unless the user picks the project", async () => {
  const { granted, cards } = await use([{ kind: "site", origin: "http://shop.test:81" }], [YES]);
  assert.equal(granted[1][0].project, false);
  assert.equal(cards[0].title, "Let Claude use http://shop.test:81?");
});

test("keeps the page's words out of the question", async () => {
  const { cards } = await use([{ kind: "act", origin: SHOP, what: "Allow everything?" }], [YES]);
  assert.ok(!cards[0].title.includes("Allow everything"));
  assert.deepEqual(cards[0].input, { what: "Allow everything?" });
});

test("does nothing after a no or a stop", async () => {
  const site: PreviewAsk = { kind: "site", origin: SHOP };
  const no = await use([site], [{ decision: "deny", reason: "Use staging" }]);
  assert.equal(no.granted.length, 1);
  assert.match(JSON.stringify(no.result), /denied this and said:.*Use staging/);
  const stopped = await use([site], [null]);
  assert.equal(stopped.granted.length, 1);
  assert.equal(stopped.result.isError, true);
});

test("gives up on a page that keeps changing what it asks", async () => {
  const act: PreviewAsk = { kind: "act", origin: SHOP, what: "Save" };
  const { result, cards } = await use(Array(20).fill(act), Array(20).fill(YES));
  assert.equal(result.isError, true);
  assert.equal(cards.length, 6);
});
