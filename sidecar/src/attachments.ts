import { readFileSync } from "node:fs";
import type { SessionMessage } from "@anthropic-ai/claude-agent-sdk";
import type { Attachment, AttachmentKind, HistoryMessage } from "./protocol.ts";

type ImageType = "image/png" | "image/jpeg" | "image/webp" | "image/gif";
export type PromptBlock =
  { type: "text"; text: string } | { type: "image"; source: { type: "base64"; media_type: ImageType; data: string } };

const IMAGE_TYPES: Record<string, ImageType> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

/** Longer pasted text is left in its file for Claude to read in parts. */
const INLINE_LIMIT = 100_000;

const KINDS: AttachmentKind[] = ["image", "file", "project", "text"];

const ESCAPES: Record<string, string> = { "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;", "\n": "&#10;" };
const escape = (value: string) => value.replace(/[&"<>\n]/g, (char) => ESCAPES[char]);
const unescape = (value: string) =>
  Object.entries(ESCAPES).reduceRight((text, [char, entity]) => text.replaceAll(entity, char), value);

const CLOSING = /<\/attachment/g;
const TAG = /^<attachment kind="([a-z]+)" name="([^"]*)" path="([^"]*)"(?: about="([^"]*)")?/;

/**
 * What Claude gets for a message. Each attachment is named in a block of its own, which is also how
 * it is found again in the saved session. The user's words come last, or a slash command among them
 * would not be recognized.
 */
export function promptBlocks(text: string, attachments: readonly Attachment[] = []): PromptBlock[] {
  const blocks = attachments.flatMap(attachmentBlocks);
  return text || !blocks.length ? [...blocks, { type: "text", text }] : blocks;
}

function attachmentBlocks(attachment: Attachment): PromptBlock[] {
  const { kind, name, path, about } = attachment;
  const fields = { kind, name, path, ...(about && { about }) };
  const tag = `<attachment ${Object.entries(fields)
    .map(([key, value]) => `${key}="${escape(value)}"`)
    .join(" ")}`;
  const alone: PromptBlock = { type: "text", text: `${tag} />` };
  if (kind === "text") {
    const pasted = read(path)?.toString("utf8");
    if (pasted === undefined || pasted.length > INLINE_LIMIT) return [alone];
    return [{ type: "text", text: `${tag}>\n${pasted.replace(CLOSING, "<\\/attachment")}\n</attachment>` }];
  }
  if (kind !== "image") return [alone];
  const media_type = IMAGE_TYPES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()];
  const data = media_type && read(path)?.toString("base64");
  return data ? [alone, { type: "image", source: { type: "base64", media_type, data } }] : [alone];
}

function read(path: string): Buffer | undefined {
  try {
    return readFileSync(path);
  } catch {
    return undefined;
  }
}

function parseTag(text: string): Attachment | null {
  const [, kind, name, path, about] = TAG.exec(text) ?? [];
  if (!KINDS.includes(kind as AttachmentKind)) return null;
  return {
    kind: kind as AttachmentKind,
    name: unescape(name),
    path: unescape(path),
    ...(about && { about: unescape(about) }),
  };
}

/** Lists a saved message's attachments beside its words. The app reads pictures from their files, so their data stays here. */
export function withAttachments<T extends SessionMessage>(entry: T): T | HistoryMessage {
  const message = entry.message as { content?: unknown } | null;
  if (entry.type !== "user" || !Array.isArray(message?.content)) return entry;
  const attachments: Attachment[] = [];
  const content = message.content.filter((block: { type?: unknown; text?: unknown } | null) => {
    if (block?.type === "image") return false;
    const found = block?.type === "text" && typeof block.text === "string" ? parseTag(block.text) : null;
    if (found) attachments.push(found);
    return !found;
  });
  if (content.length === message.content.length) return entry;
  return { ...entry, message: { ...message, content }, ...(attachments.length && { attachments }) };
}

/** Lets Claude read a session's attachments, which lie outside its folder, without asking. */
export function readRule(folder: string): string {
  const path = folder.replaceAll("\\", "/").replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`);
  return `Read(/${path}/**)`;
}
