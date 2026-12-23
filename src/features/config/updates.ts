import type { LookedAt } from "./inspect";

export interface SourceInfo {
  source: string;
  url: string | null;
  version: string | null;
  addedAt: number;
  edited: string[];
}

export interface Change {
  name: string;
  runs: boolean;
  before: string | null;
  after: string | null;
  gone: boolean;
  /** You changed it too. */
  yours: boolean;
}

export interface Update {
  version: string | null;
  changes: Change[];
}

export const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "");

export const filesChanged = (count: number) => `${count} ${count === 1 ? "file" : "files"} changed`;

export const whenAdded = (at: number, now = new Date()) => {
  const then = new Date(at);
  const year = then.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return then.toLocaleDateString("en-GB", { day: "numeric", month: "long", year });
};

/** The new files, as the check for things worth reading takes them. */
export const arriving = (changes: Change[]): LookedAt[] =>
  changes
    .filter(({ gone }) => !gone)
    .map(({ name, runs, after }) => ({ name, runs, text: after, size: after?.length ?? 0 }));
