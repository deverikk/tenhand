import type { Credit, ReviewThread, ThreadComment } from "./threads";

export type BodyPart = { kind: "text"; text: string } | { kind: "suggestion"; index: number; lines: string[] };

/** A comment's text with its ```suggestion blocks taken out, in order. */
export function bodyParts(body: string): BodyPart[] {
  const parts: BodyPart[] = [];
  let text: string[] = [];
  let fence: { mark: string; lines: string[] | null } | null = null;
  let count = 0;
  const flush = () => {
    if (text.some((line) => line.trim())) parts.push({ kind: "text", text: text.join("\n") });
    text = [];
  };
  for (const line of body.split(/\r?\n/)) {
    const found = /^ {0,3}(`{3,}|~{3,})\s*(.*)$/.exec(line);
    if (!fence) {
      if (found && /^suggestion\s*$/i.test(found[2])) {
        flush();
        fence = { mark: found[1], lines: [] };
        continue;
      }
      if (found) fence = { mark: found[1], lines: null };
      text.push(line);
      continue;
    }
    const closes = found && !found[2] && found[1][0] === fence.mark[0] && found[1].length >= fence.mark.length;
    if (!fence.lines) text.push(line);
    else if (!closes) fence.lines.push(line);
    else parts.push({ kind: "suggestion", index: count++, lines: fence.lines });
    if (closes) fence = null;
  }
  if (fence?.lines) parts.push({ kind: "suggestion", index: count, lines: fence.lines });
  flush();
  return parts;
}

/** One suggestion, ready to be committed. */
export interface Pick {
  key: string;
  thread: string;
  file: string;
  line: number;
  endLine: number;
  was: string[] | null;
  lines: string[];
  by: string;
  credit: Credit | null;
}

export const pickOf = (thread: ReviewThread, comment: ThreadComment, index: number, lines: string[]): Pick => ({
  key: `${comment.id}:${index}`,
  thread: thread.id,
  file: thread.path,
  line: thread.startLine,
  endLine: thread.line,
  was: thread.code,
  lines,
  by: comment.author,
  credit: comment.credit,
});

export const clash = (pick: Pick, others: Pick[]) =>
  others.find(
    (other) =>
      other.key !== pick.key && other.file === pick.file && other.line <= pick.endLine && pick.line <= other.endLine,
  );

export const listed = (names: string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");

export const fromWhom = (picks: Pick[]) => `From ${listed([...new Set(picks.map((pick) => pick.by))])}`;

export const suggestionCount = (count: number) => `${count} ${count === 1 ? "suggestion" : "suggestions"}`;
