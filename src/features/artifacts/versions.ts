import { invoke } from "@tauri-apps/api/core";
import { diffArrays } from "diff";

export interface Version {
  id: number;
  number: number;
  message: string | null;
  /** The number of the version this one brought back. */
  restored: number | null;
  added: number | null;
  removed: number | null;
  createdAt: number;
}

export interface Versions {
  /** Newest first. */
  versions: Version[];
  /** False while the file has changes no version has yet. */
  complete: boolean;
}

export const readVersions = (sessionId: string, cwd: string, name: string) =>
  invoke<Versions>("artifact_versions", { sessionId, cwd, name });

export const bringBack = (sessionId: string, cwd: string, name: string, version: number) =>
  invoke<void>("bring_back_artifact", { sessionId, cwd, name, version });

export function versionTitle({ number, message, restored }: Version): string {
  if (restored !== null) return `Brought back v${restored}`;
  if (message) return message;
  return number === 1 ? "First version" : "Changed outside the chat";
}

export function linesChanged({ added, removed }: Version): string | null {
  if (added === null || removed === null) return null;
  const lines = Math.max(added, removed);
  return `${lines} ${lines === 1 ? "line" : "lines"} changed`;
}

/** The version that came before, among those still kept. */
export const versionBefore = (versions: Version[], id: number): Version | undefined =>
  versions[versions.findIndex((one) => one.id === id) + 1];

export interface Compared {
  /** Which blocks of the later page are new or changed. */
  added: number[];
  /** Where each change is, on both pages. */
  stops: { before: number; after: number }[];
}

const TIME_LIMIT_MS = 1000;

/** Compares two pages by the texts on them. Null when they are too different to compare in time. */
export function compareTexts(before: string[], after: string[]): Compared | null {
  const parts = diffArrays(before, after, { timeout: TIME_LIMIT_MS });
  if (!parts) return null;
  const compared: Compared = { added: [], stops: [] };
  let [left, right, inChange] = [0, 0, false];
  for (const { added, removed, count } of parts) {
    if ((added || removed) && !inChange) {
      compared.stops.push({
        before: Math.min(left, Math.max(0, before.length - 1)),
        after: Math.min(right, Math.max(0, after.length - 1)),
      });
    }
    inChange = Boolean(added || removed);
    if (added) for (let i = 0; i < count; i++) compared.added.push(right + i);
    if (!added) left += count;
    if (!removed) right += count;
  }
  return compared;
}

export const changesText = (count: number) => {
  if (!count) return "The text is the same";
  return `${count} ${count === 1 ? "change" : "changes"}`;
};
