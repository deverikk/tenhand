import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { SessionMessage } from "@anthropic-ai/claude-agent-sdk";
import { promptBlocks, readRule, withAttachments } from "./attachments.ts";
import type { Attachment } from "./protocol.ts";

const folder = mkdtempSync(join(tmpdir(), "tenhand-attachments-"));
after(() => rmSync(folder, { recursive: true }));

function file(name: string, content: string) {
  const path = join(folder, name);
  writeFileSync(path, content);
  return path;
}

const saved = (content: unknown) =>
  ({ type: "user", uuid: "u", message: { role: "user", content } }) as unknown as SessionMessage;

const reopened = (content: unknown) => {
  const { message, attachments } = withAttachments(saved(content)) as {
    message: { content: unknown };
    attachments?: Attachment[];
  };
  return { content: message.content, attachments };
};

test("sends a message without attachments as it was", () => {
  assert.deepEqual(promptBlocks("Hi"), [{ type: "text", text: "Hi" }]);
});

test("puts the words last, so a slash command still works", () => {
  const picture: Attachment = { kind: "image", name: "shot.png", path: file("shot.png", "pixels") };
  const blocks = promptBlocks("/review", [picture]);
  assert.deepEqual(
    blocks.map(({ type }) => type),
    ["text", "image", "text"],
  );
  assert.deepEqual(blocks[1], {
    type: "image",
    source: { type: "base64", media_type: "image/png", data: Buffer.from("pixels").toString("base64") },
  });
  assert.deepEqual(blocks[2], { type: "text", text: "/review" });
});

test("sends attachments without any words", () => {
  const blocks = promptBlocks("", [{ kind: "file", name: "a.pdf", path: "C:\\a.pdf" }]);
  assert.deepEqual(blocks, [{ type: "text", text: '<attachment kind="file" name="a.pdf" path="C:\\a.pdf" />' }]);
});

test("finds every attachment again in the saved message", () => {
  const attachments: Attachment[] = [
    { kind: "image", name: 'a "big" <one> & more.png', path: file("a.png", "x"), about: "20 × 10" },
    { kind: "text", name: "Pasted text", path: file("p.txt", "one\n</attachment>\ntwo"), about: "3 lines" },
    { kind: "project", name: "main.ts", path: "C:\\work\\main.ts" },
  ];
  const { content, attachments: found } = reopened(promptBlocks("Look", attachments));
  assert.deepEqual(found, attachments);
  assert.deepEqual(content, [{ type: "text", text: "Look" }]);
});

test("gives Claude pasted text whole, unless it is very long", () => {
  const short = promptBlocks("", [{ kind: "text", name: "Pasted text", path: file("s.txt", "line one\nline two") }]);
  assert.match((short[0] as { text: string }).text, />\nline one\nline two\n<\/attachment>$/);
  const long = promptBlocks("", [{ kind: "text", name: "Pasted text", path: file("l.txt", "x".repeat(200_000)) }]);
  assert.match((long[0] as { text: string }).text, /l\.txt" \/>$/);
});

test("still names a picture whose file is gone", () => {
  const blocks = promptBlocks("Hi", [{ kind: "image", name: "gone.png", path: join(folder, "gone.png") }]);
  assert.deepEqual(
    blocks.map(({ type }) => type),
    ["text", "text"],
  );
});

test("leaves other saved messages alone, except for picture data", () => {
  const typed = saved('<attachment kind="file"');
  assert.equal(withAttachments(typed), typed);
  const result = saved([{ type: "tool_result", tool_use_id: "t", content: "ok" }]);
  assert.equal(withAttachments(result), result);
  const terminal = reopened([
    { type: "text", text: "[Image #1]" },
    { type: "image", source: {} },
  ]);
  assert.deepEqual(terminal, { content: [{ type: "text", text: "[Image #1]" }], attachments: undefined });
});

test("allows reading only the session's own folder", () => {
  assert.equal(readRule("C:\\Users\\me\\attachments\\s1"), "Read(//c/Users/me/attachments/s1/**)");
});
