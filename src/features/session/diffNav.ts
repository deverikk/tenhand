import { createEffect, createSignal, on, onCleanup } from "solid-js";
import { threadKey, threadLine, type Thread } from "./comments";
import { isGenerated, type ChangedFile } from "./review";

/** What the diff on screen can do for the keys and arrows. */
export interface DiffHandle {
  count(): number;
  go(index: number): void;
  comment(index: number): void;
  toThread(key: string): void;
}

export interface CommentStop {
  key: string;
  file: string;
}

export type DiffStep = "next" | "previous";

export type DiffKeyAction =
  "nextChange" | "previousChange" | "nextFile" | "previousFile" | "nextComment" | "comment" | "viewed" | "help";

export const DIFF_KEYS: { keys: string[]; label: string }[] = [
  { keys: ["J"], label: "Next change" },
  { keys: ["K"], label: "Previous change" },
  { keys: ["]", "["], label: "Next or previous file" },
  { keys: ["N"], label: "Next open comment" },
  { keys: ["C"], label: "Comment on this change" },
  { keys: ["V"], label: "Viewed, and on to the next file" },
  { keys: ["?"], label: "Show these" },
];

const ACTIONS: Record<string, DiffKeyAction> = {
  j: "nextChange",
  k: "previousChange",
  "]": "nextFile",
  "[": "previousFile",
  n: "nextComment",
  c: "comment",
  v: "viewed",
  "?": "help",
};

export function diffKeyAction(e: {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  getModifierState?(key: string): boolean;
}): DiffKeyAction | undefined {
  // On many keyboards the brackets are typed with AltGr, which also reports Ctrl and Alt.
  const typed = e.getModifierState?.("AltGraph") && /^[[\]?]$/.test(e.key);
  if (!typed && (e.ctrlKey || e.altKey || e.metaKey)) return undefined;
  if (e.key === "F7") return e.shiftKey ? "previousChange" : "nextChange";
  if (e.shiftKey && /^[a-z]$/i.test(e.key)) return undefined;
  return ACTIONS[e.key.toLowerCase()];
}

/** The next file worth stopping at: files marked viewed and folded ones are skipped. */
export function fileAfter(
  files: readonly ChangedFile[],
  current: string | null,
  step: DiffStep,
  skip: (file: ChangedFile) => boolean,
): ChangedFile | undefined {
  const at = files.findIndex((file) => file.path === current);
  const ahead = step === "next" ? files.slice(at + 1) : files.slice(0, Math.max(0, at)).reverse();
  return ahead.find((file) => !isGenerated(file) && !skip(file));
}

/** Comments in reading order: by file as listed, then by line. */
export function commentStops(files: readonly ChangedFile[], threadsOf: (path: string) => Thread[]): CommentStop[] {
  return files.flatMap((file) =>
    threadsOf(file.path)
      .filter((thread) => thread.kind !== "draft")
      .sort((a, b) => threadLine(a) - threadLine(b))
      .map((thread) => ({ key: threadKey(thread), file: file.path })),
  );
}

const NOTICE_MS = 2500;

export function createDiffNav(options: {
  files(): readonly ChangedFile[];
  selected(): string | null;
  select(path: string): void;
  isViewed(file: ChangedFile): boolean;
  markViewed(file: ChangedFile, on: boolean): void;
  comments(): CommentStop[];
}) {
  let handle: DiffHandle | null = null;
  let entry: { file: string; at: DiffStep | { thread: string } } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const [index, setIndex] = createSignal(-1);
  const [count, setCount] = createSignal(0);
  const [stop, setStop] = createSignal<string | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [notice, setNotice] = createSignal("");

  const say = (text: string) => {
    clearTimeout(timer);
    setNotice(text);
    if (text) timer = setTimeout(() => setNotice(""), NOTICE_MS);
  };
  onCleanup(() => clearTimeout(timer));

  const go = (to: number) => {
    setIndex(to);
    handle?.go(to);
  };

  const open = (file: string, at: DiffStep | { thread: string }) => {
    entry = { file, at };
    options.select(file);
  };

  const enter = () => {
    if (!handle || entry?.file !== options.selected()) return;
    const { at } = entry!;
    entry = null;
    if (typeof at === "object") handle.toThread(at.thread);
    else if (handle.count()) go(at === "next" ? 0 : handle.count() - 1);
  };

  createEffect(
    on(options.selected, (file) => {
      if (entry && entry.file !== file) entry = null;
      const stopFile = options.comments().find((one) => one.key === stop())?.file;
      if (stopFile !== file) setStop(null);
    }),
  );

  const change = (step: DiffStep) => {
    if (loading() && !handle) return;
    say("");
    const total = handle?.count() ?? 0;
    const to = step === "next" ? index() + 1 : index() - 1;
    if (to >= 0 && to < total) return go(to);
    const file = fileAfter(options.files(), options.selected(), step, options.isViewed);
    if (file) open(file.path, step);
    else say(step === "next" ? "That was the last change" : "That was the first change");
  };

  const file = (step: DiffStep) => {
    say("");
    const found = fileAfter(options.files(), options.selected(), step, options.isViewed);
    if (found) open(found.path, "next");
    else say(step === "next" ? "That was the last file" : "That was the first file");
  };

  const comment = (step: DiffStep) => {
    say("");
    const all = options.comments();
    if (!all.length) return say("No open comments");
    const order = options.files().map((one) => one.path);
    const here = order.indexOf(options.selected() ?? "");
    const at = all.findIndex((one) => one.key === stop());
    const found =
      at >= 0
        ? all[step === "next" ? at + 1 : at - 1]
        : step === "next"
          ? all.find((one) => order.indexOf(one.file) >= here)
          : [...all].reverse().find((one) => order.indexOf(one.file) < here);
    if (!found) return say(step === "next" ? "That was the last comment" : "That was the first comment");
    show(found);
  };

  const show = ({ key, file }: CommentStop) => {
    setStop(key);
    if (file === options.selected() && handle) handle.toThread(key);
    else open(file, { thread: key });
  };

  const viewed = () => {
    say("");
    const now = options.files().find((one) => one.path === options.selected());
    if (!now) return;
    const next = fileAfter(options.files(), now.path, "next", options.isViewed);
    options.markViewed(now, true);
    if (next) open(next.path, "next");
    else say("That was the last file");
  };

  return {
    attach(next: DiffHandle) {
      handle = next;
      setIndex(-1);
      setCount(next.count());
      enter();
    },
    detach(old: DiffHandle) {
      if (handle !== old) return;
      handle = null;
      setIndex(-1);
      setCount(0);
    },
    /** The cursor or a click put the reader on another change. */
    moved: setIndex,
    setLoading,
    index,
    count,
    notice,
    commentIndex: () => options.comments().findIndex((one) => one.key === stop()),
    commentCount: () => options.comments().length,
    change,
    file,
    comment,
    show,
    viewed,
    commentHere: () => handle?.count() && handle.comment(Math.max(0, index())),
  };
}

export type DiffNav = ReturnType<typeof createDiffNav>;
