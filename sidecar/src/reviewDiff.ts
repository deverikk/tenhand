import type { ReviewFile, ReviewSide } from "./protocol.ts";

export interface DiffRow {
  kind: "same" | "added" | "removed";
  /** Its line in the file before and after; null on the side it isn't in. */
  old: number | null;
  new: number | null;
  text: string;
}

export interface Place {
  file: string;
  side: ReviewSide;
  line: number;
  endLine: number;
  snippet: string;
}

export interface WantedPlace {
  file: string;
  side?: ReviewSide;
  line: number;
  endLine?: number;
  code: string;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function parsePatch(patch: string): DiffRow[][] {
  const hunks: DiffRow[][] = [];
  let rows: DiffRow[] = [];
  let [oldLine, newLine, oldLeft, newLeft] = [0, 0, 0, 0];
  for (const raw of patch.split("\n")) {
    // Counted, as a removed line can itself look like a header.
    if (oldLeft <= 0 && newLeft <= 0) {
      const found = HUNK.exec(raw);
      if (!found) continue;
      [oldLine, newLine] = [Number(found[1]), Number(found[3])];
      [oldLeft, newLeft] = [Number(found[2] ?? 1), Number(found[4] ?? 1)];
      hunks.push((rows = []));
      continue;
    }
    const mark = raw[0];
    const text = raw.slice(1).replace(/\r$/, "");
    if (mark === "+") {
      rows.push({ kind: "added", old: null, new: newLine++, text });
      newLeft--;
    } else if (mark === "-") {
      rows.push({ kind: "removed", old: oldLine++, new: null, text });
      oldLeft--;
    } else if (mark === " ") {
      rows.push({ kind: "same", old: oldLine++, new: newLine++, text });
      oldLeft--;
      newLeft--;
    }
  }
  return hunks;
}

const STATUS = { A: "new file", M: "changed", D: "deleted", R: "renamed" } as const;

const MARK = { same: " ", added: "+", removed: "-" } as const;

const column = (line: number | null) => String(line ?? "").padStart(5);

/** A file's changes with every line's number written out, so Claude never has to count. */
export function numbered(file: ReviewFile): string {
  const head = `=== ${file.path} (${STATUS[file.status]}${file.oldPath ? ` from ${file.oldPath}` : ""}) ===`;
  const hunks = parsePatch(file.patch).map((rows) =>
    rows.map((row) => `${column(row.old)} ${column(row.new)} ${MARK[row.kind]} ${row.text}`).join("\n"),
  );
  return [head, hunks.join("\n  ...\n") || "(no lines changed)"].join("\n");
}

const plain = (path: string) => path.replaceAll("\\", "/").replace(/^\.\//, "");

export const findFile = (files: readonly ReviewFile[], path: string) => files.find((file) => file.path === plain(path));

/** The place in the diff a comment is about, or null when no line there has the code it quotes. */
export function placeIn(files: readonly ReviewFile[], wanted: WantedPlace): Place | null {
  const file = findFile(files, wanted.file);
  if (!file) return null;
  const hunks = parsePatch(file.patch);
  const quoted = wanted.code.split("\n").find((line) => line.trim()) ?? "";
  const asked = wanted.side ?? "new";
  for (const side of [asked, asked === "new" ? "old" : "new"] as const) {
    const place = placeOn(hunks, side, wanted, quoted.trim());
    if (place) return { file: file.path, ...place };
  }
  return null;
}

function placeOn(hunks: DiffRow[][], side: ReviewSide, wanted: WantedPlace, quoted: string) {
  const sides = hunks.map((rows) => rows.filter((row) => row[side] !== null));
  const found = sides
    .flatMap((rows) => rows.map((row, at) => ({ rows, at, line: row[side]!, text: row.text.trim() })))
    .filter(({ text }) => text === quoted)
    .sort((a, b) => Math.abs(a.line - wanted.line) - Math.abs(b.line - wanted.line))[0];
  // An empty line says nothing about where it is, so only its number can.
  if (!found || (!quoted && found.line !== wanted.line)) return null;
  const more = Math.max(0, Math.floor((wanted.endLine ?? wanted.line) - wanted.line));
  const rows = found.rows.slice(found.at, found.at + more + 1);
  return {
    side,
    line: found.line,
    endLine: rows.at(-1)![side]!,
    snippet: rows.map((row) => row.text).join("\n"),
  };
}
