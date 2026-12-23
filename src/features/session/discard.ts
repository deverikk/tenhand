import type { Chunk } from "./comments";
import type { PendingFile } from "./commitFiles";
import { fileName, filesText, type ChangedFile } from "./review";

/** Lines of the file on disk. Where lines were only removed, `to` is one less than `from`. */
export interface Lines {
  from: number;
  to: number;
}

export interface Discarded {
  checkpoint: string;
  count: number;
  files: { path: string; stamp: string }[];
}

export const newLines = (chunk: Chunk): Lines => ({ from: chunk.fromB, to: Math.max(chunk.toB, chunk.fromB - 1) });

export function meets(a: Lines, b: Lines): boolean {
  if (a.to < a.from || b.to < b.from) return a.from <= b.to + 1 && b.from <= a.to + 1;
  return a.from <= b.to && b.from <= a.to;
}

export const pathsOf = (file: ChangedFile) => (file.oldPath ? [file.path, file.oldPath] : [file.path]);

export function isUncommitted(file: ChangedFile, pending: readonly PendingFile[]): boolean {
  const paths = pathsOf(file);
  return pending.some((one) => paths.includes(one.path) || (!!one.oldPath && paths.includes(one.oldPath)));
}

const lines = (count: number, what: string) => `${count} ${what} ${count === 1 ? "line" : "lines"}`;

export function discardedText(file: ChangedFile): string {
  const parts = [
    file.added ? lines(file.added, "added") : "",
    file.removed ? lines(file.removed, "removed") : "",
  ].filter(Boolean);
  return `Discarded ${fileName(file.path)}${parts.length ? `, ${parts.join(" and ")}` : ""}.`;
}

export const discardAllConfirm = (count: number) => ({
  title: `Discard all ${filesText(count)}?`,
  body: "This folder goes back to its last commit. You can bring the changes back from the checkpoints list until this session is deleted.",
  action: `Discard ${filesText(count)}`,
  danger: true,
});
