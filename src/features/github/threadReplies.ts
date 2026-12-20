import { createSignal } from "solid-js";
import type { ReviewThread } from "./threads";

const quote = (text: string) =>
  text
    .trim()
    .split(/\r?\n/)
    .map((line) => `   > ${line}`)
    .join("\n");

const names = (people: string[]) =>
  people.length > 2 ? `${people.slice(0, -1).join(", ")} and ${people.at(-1)}` : people.join(" and ");

/** One message for Claude: each thread's place and what was said, and how to report back. */
export function threadsMessage(handoff: {
  number: number;
  title: string;
  branch: string;
  tag: string;
  viewer: string;
  threads: ReviewThread[];
}): string {
  const { threads, tag } = handoff;
  const reviewers = [...new Set(threads.map((thread) => thread.comments[0]?.author).filter(Boolean))].filter(
    (login) => login !== handoff.viewer,
  );
  const items = threads.map((thread, index) => {
    const said = thread.comments.map((comment, at) =>
      at === 0
        ? quote(comment.body)
        : `   ${comment.author === handoff.viewer ? "I" : comment.author} replied:\n${quote(comment.body)}`,
    );
    const where = `${thread.path}, ${thread.side === "old" ? "old version, " : ""}line ${thread.line}`;
    const author = thread.comments[0]?.author;
    return `${index + 1}. [#${tag}.${index + 1}] ${where}${author ? ` · ${author}` : ""}${thread.outdated ? " (the code has changed since)" : ""}\n${said.join("\n")}`;
  });
  const count = threads.length === 1 ? "a review thread" : `${threads.length} review threads`;
  return [
    `Address ${count} on #${handoff.number} (${handoff.title})${reviewers.length ? ` from ${names(reviewers)}` : ""}:`,
    "",
    items.join("\n\n"),
    "",
    `Work on ${handoff.branch} and push your fixes. Don't reply on GitHub yourself: I'll read your replies and post them.`,
    `When you're done, end your answer with one line per thread, written as a reply to the reviewer, like this:`,
    `[#${tag}.1] Swapped the order of the buttons in a3f9c21.`,
  ].join("\n");
}

/** The "[#tag.n] reply" lines in Claude's answer; the last one wins when a thread repeats. */
export function parseThreadReplies(text: string): { tag: string; index: number; text: string }[] {
  const replies = new Map<string, { tag: string; index: number; text: string }>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:[-*]\s*)?\[#([a-z0-9]{3,8})\.(\d+)\]\s*(.+?)\s*$/.exec(line);
    if (match) replies.set(`${match[1]}.${match[2]}`, { tag: match[1], index: Number(match[2]), text: match[3] });
  }
  return [...replies.values()];
}

interface Handoff {
  repo: string;
  number: number;
  threads: string[];
  at: number;
}

type Drafts = Record<string, Record<string, string>>;

const HANDOFFS = "tenhand.github.threadHandoffs";
const DRAFTS = "tenhand.github.replyDrafts";
const KEEP_FOR = 7 * 24 * 60 * 60 * 1000;

const read = <T>(key: string, fallback: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T | null) ?? fallback;
  } catch {
    return fallback;
  }
};

const [handoffs, setHandoffs] = createSignal<Record<string, Handoff>>(read(HANDOFFS, {}));
const [drafts, setDrafts] = createSignal<Drafts>(read(DRAFTS, {}));

const saveHandoffs = (next: Record<string, Handoff>) => {
  setHandoffs(next);
  localStorage.setItem(HANDOFFS, JSON.stringify(next));
};
const saveDrafts = (next: Drafts) => {
  setDrafts(next);
  localStorage.setItem(DRAFTS, JSON.stringify(next));
};

const pullKey = (repo: string, number: number) => `${repo}#${number}`;

/** Remembers which threads went to Claude, under a tag its replies will carry. */
export function rememberHandoff(repo: string, number: number, threads: string[], now = Date.now()): string {
  const kept = Object.fromEntries(Object.entries(handoffs()).filter(([, handoff]) => now - handoff.at < KEEP_FOR));
  let tag: string;
  do tag = Math.random().toString(36).slice(2, 5).padEnd(3, "0");
  while (kept[tag]);
  saveHandoffs({ ...kept, [tag]: { repo, number, threads, at: now } });
  return tag;
}

/** Turns the reply lines in an answer of Claude's into drafts on their threads. */
export function takeReplies(text: string) {
  const found = parseThreadReplies(text).filter((reply) => handoffs()[reply.tag]);
  if (!found.length) return;
  const next: Drafts = { ...drafts() };
  for (const reply of found) {
    const handoff = handoffs()[reply.tag];
    const thread = handoff.threads[reply.index - 1];
    if (!thread) continue;
    const key = pullKey(handoff.repo, handoff.number);
    next[key] = { ...next[key], [thread]: reply.text };
  }
  saveDrafts(next);
  const left = { ...handoffs() };
  for (const reply of found) delete left[reply.tag];
  saveHandoffs(left);
}

export const draftReply = (repo: string, number: number, thread: string) => drafts()[pullKey(repo, number)]?.[thread];

export function setDraftReply(repo: string, number: number, thread: string, text: string | null) {
  const key = pullKey(repo, number);
  const forPull = { ...drafts()[key] };
  if (text === null) delete forPull[thread];
  else forPull[thread] = text;
  const next = { ...drafts() };
  if (Object.keys(forPull).length) next[key] = forPull;
  else delete next[key];
  saveDrafts(next);
}
