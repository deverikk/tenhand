import type { Attachment } from "./protocol";
import { baseName } from "./paths";
import { formatSize } from "./worktrees";

export const MOST_PICTURES = 20;
/** Claude Code scales larger pictures down to this itself. */
export const LONGEST_SIDE = 2000;
/** Keeps a message full of pictures well below what one request can carry. */
export const LARGEST_PICTURE = 1_000_000;

const LARGEST_FILE = "30 MB";
const LONG_PASTE = { lines: 20, characters: 2000 };

/** What the app made of a dropped, picked or pasted file. */
export interface Added {
  outcome: "picture" | "file" | "project" | "folder" | "missing" | "tooBig" | "unreadable";
  name: string;
  path: string;
  size: number;
  pages: number | null;
}

export const lineCount = (text: string) => text.replace(/\n$/, "").split("\n").length;

export const isLongPaste = (text: string) => text.length > LONG_PASTE.characters || lineCount(text) > LONG_PASTE.lines;

const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

export const aboutText = (text: string) => counted(lineCount(text), "line");

const extensionOf = (name: string) => /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? "";

export function aboutFile({ name, size, pages }: Pick<Added, "name" | "size" | "pages">): string {
  if (pages) return `PDF · ${counted(pages, "page")}`;
  const extension = extensionOf(name);
  const type = !extension || extension === "txt" ? "Text" : extension.toUpperCase();
  return `${type} · ${formatSize(size)}`;
}

/** Why a file can't go with the message, or null when it can. */
export function problemWith({ outcome, name, size }: Added): string | null {
  if (outcome === "missing") return "Not there any more";
  if (outcome === "tooBig") return `Too big: ${formatSize(size)}, the most is ${LARGEST_FILE}`;
  if (outcome === "unreadable") return `Claude can't read ${extensionOf(name) || "these"} files`;
  return null;
}

export const TOO_MANY = `${MOST_PICTURES} pictures is the most one message can carry`;

/** What a message is called where only words fit. The app names its checkpoints the same way. */
export const labelOf = (text: string, attachments: readonly Attachment[] = []) =>
  text.trim() || !attachments.length ? text : attachments.map(({ name }) => name).join(", ");

const KIND_NAMES = { image: "picture", file: "file", project: "file", text: "text" } as const;

export const spokenName = ({ kind, name }: Pick<Attachment, "kind" | "name">, index: number, count: number) =>
  `${kind === "image" ? name.replace(/\.[^.]+$/, "") : name}, ${KIND_NAMES[kind]}, ${index + 1} of ${count}`;

export function tooltipOf({ kind, name, about }: Pick<Attachment, "kind" | "name" | "about">): string {
  const what = [name, about].filter(Boolean).join(" · ");
  if (kind === "project") return `${what}\nThe file itself. Claude reads the current version`;
  if (kind === "file") return `${what}\nA copy, as it is now`;
  return what;
}

export function fitWithin(width: number, height: number, longest = LONGEST_SIDE) {
  const scale = Math.min(1, longest / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const starts = (bytes: Uint8Array, text: string, at = 0) =>
  [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));

/** The type Claude takes a picture as, told by its content: a wrong name would fail the whole message. */
export function pictureType(bytes: Uint8Array): "png" | "jpg" | "gif" | "webp" | null {
  if (bytes[0] === 0x89 && starts(bytes, "PNG", 1)) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (starts(bytes, "GIF8")) return "gif";
  if (starts(bytes, "RIFF") && starts(bytes, "WEBP", 8)) return "webp";
  return null;
}

export const renamed = (name: string, extension: string) =>
  extensionOf(name) === extension || (extension === "jpg" && extensionOf(name) === "jpeg")
    ? name
    : `${name.replace(/\.[^.]+$/, "")}.${extension}`;

/** How many tiles fit in the rows there are, leaving room for a last tile that counts the rest. */
export function tilesThatFit(widths: readonly number[], room: number, rows: number, gap: number, more: number): number {
  const fits = (count: number, extra: number) => {
    let [row, used] = [1, 0];
    for (const width of [...widths.slice(0, count), ...(extra ? [extra] : [])]) {
      const next = used ? used + gap + width : width;
      if (next <= room || !used) used = next;
      else [row, used] = [row + 1, width];
    }
    return row <= rows;
  };
  if (fits(widths.length, 0)) return widths.length;
  let count = widths.length - 1;
  while (count > 0 && !fits(count, more)) count--;
  return count;
}

/** The words over the chat while files are dragged across it. */
export function dropWords(paths: readonly string[], folders: readonly string[]): { title: string; note: string } {
  const files = paths.length - folders.length;
  if (files)
    return {
      title: `Drop to attach ${counted(files, "file")}`,
      note: `${files === 1 ? "It goes" : "They go"} with your next message`,
    };
  const what = folders.length === 1 ? baseName(folders[0]) : counted(folders.length, "folder");
  return { title: `Drop to mention ${what}`, note: "The path goes into your message" };
}

export const quotedPath = (path: string) => (/\s/.test(path) ? `"${path}"` : path);

/** A copied screenshot has no name of its own. */
export function pastedName(file: { name: string; type: string }, at: Date): string {
  if (file.name && !/^image\.\w+$/.test(file.name)) return file.name;
  const two = (value: number) => String(value).padStart(2, "0");
  return `Screenshot ${two(at.getHours())}.${two(at.getMinutes())}.${file.type.split("/")[1] || "png"}`;
}
