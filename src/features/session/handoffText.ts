import type { Turn } from "./messages";
import { relativePath } from "./paths";
import { changedIn } from "./sameFiles";
import { tasksByTurn, type Task } from "./taskList";

export const HEADINGS = ["Goal", "Done", "Decided", "Next"] as const;

export const emptySummary = () => HEADINGS.map((heading) => `${heading}\n`).join("\n");

const MOST_FILES = 40;
const MOST_ASKED = 12;

export const tasksLeft = (turns: readonly Turn[]): Task[] =>
  (tasksByTurn(turns).at(-1)?.tasks ?? []).filter(({ status }) => status === "pending" || status === "doing");

export const filesChanged = (turns: readonly Turn[], cwd: string): string[] =>
  [...changedIn(turns, cwd).values()].map((path) => relativePath(path, cwd).replaceAll("\\", "/"));

const oneLine = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
};

/** What is known without Claude, for when it can't write the summary. */
export function factsOf(turns: readonly Turn[]): string {
  const asked = turns.map(({ prompt }) => oneLine(prompt)).filter(Boolean);
  const [first, ...later] = asked;
  const shown = later.slice(-MOST_ASKED);
  const left = tasksLeft(turns);
  return [
    `Goal\n${first ?? ""}`,
    `Done\n${shown.length ? `You also asked, in this order:\n${shown.map((text) => `- ${text}`).join("\n")}` : ""}`,
    "Decided\n",
    `Next\n${left.map(({ text }) => `- ${text}`).join("\n")}`,
  ].join("\n\n");
}

export interface GoesAlong {
  tasks: boolean;
  files: boolean;
}

const OPENING = /^Handed off from “(.*)”\.$/;

/** The new session's first message, whose first line tells the chat to show it folded. */
export function handoffPrompt(
  from: { title: string; turns: readonly Turn[]; cwd: string },
  summary: string,
  along: GoesAlong,
): string {
  const left = along.tasks ? tasksLeft(from.turns) : [];
  const files = along.files ? filesChanged(from.turns, from.cwd) : [];
  const more = files.length - MOST_FILES;
  const list = (title: string, lines: string[]) => lines.length && `${title}\n${lines.map((l) => `- ${l}`).join("\n")}`;
  return [
    `Handed off from “${oneLine(from.title)}”.`,
    summary.trim(),
    list(
      "Tasks left",
      left.map(({ text }) => text),
    ),
    list("Files it changed", more > 0 ? [...files.slice(0, MOST_FILES), `and ${more} more`] : files),
    "This session works in the same folder, so the changes are already here. Read what you need, then go on with Next.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Taken apart again, so the chat can show it folded. */
export function readHandoff(prompt: string): { title: string; body: string } | null {
  const [opening, ...rest] = prompt.split("\n");
  const found = OPENING.exec(opening);
  return found && { title: found[1], body: rest.join("\n").trim() };
}

/** "Search (2)", then "Search (3)". */
export function nextTitle(title: string): string {
  const found = /^(.*) \((\d+)\)$/.exec(title);
  return found ? `${found[1]} (${Number(found[2]) + 1})` : `${title} (2)`;
}

/** Under which the chat remembers whether the summary is open. */
export const handoffKey = (turnId: string) => `${turnId}/handoff`;
