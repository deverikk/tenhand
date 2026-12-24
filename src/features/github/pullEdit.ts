import { createSignal } from "solid-js";
import { timeAgo } from "../session/history";
import type { ChangedFile } from "../session/review";
import type { ListError } from "./pulls";
import { explain } from "./pulls";

export interface Written {
  title: string;
  body: string;
}

/** Text typed over a pull request's own, and what it was typed over. */
export interface Edit {
  before: Written;
  after: Written;
}

export interface Reviewer {
  id: string;
  name: string;
  team: boolean;
  state: "asked" | "approved" | "changes" | "commented" | "dismissed";
  at: string | null;
}

export interface People {
  id: string;
  draft: boolean;
  canEdit: boolean;
  canAsk: boolean;
  reviewers: Reviewer[];
}

export interface Choice {
  id: string;
  name: string;
  team: boolean;
  why: string | null;
}

export interface Choices {
  suggested: Choice[];
  everyone: Choice[];
}

export interface Refused {
  id: string;
  message: string;
}

export interface Pick {
  key: string;
  name: string;
  note?: string;
}

export interface PickGroup {
  title?: string;
  picks: Pick[];
}

const SAVED = "tenhand.github.edits";

const unix = (text: string) => text.replace(/\r\n/g, "\n");

export const written = (pull: Written): Written => ({ title: pull.title, body: unix(pull.body) });

export const sameText = (a: Written, b: Written) =>
  a.title.trim() === b.title.trim() && unix(a.body).trimEnd() === unix(b.body).trimEnd();

export const isUnsaved = (edit: Edit) => !sameText(edit.before, edit.after);

export function parseEdits(saved: string | null): Record<string, Edit> {
  const isWritten = (value: unknown): value is Written =>
    typeof (value as Written)?.title === "string" && typeof (value as Written)?.body === "string";
  try {
    const read = JSON.parse(saved ?? "{}") as Record<string, Edit>;
    return Object.fromEntries(
      Object.entries(read).filter(([, edit]) => isWritten(edit?.before) && isWritten(edit?.after)),
    );
  } catch {
    return {};
  }
}

const [edits, setEdits] = createSignal(parseEdits(localStorage.getItem(SAVED)));

function keep(next: Record<string, Edit>) {
  setEdits(next);
  const unsaved = Object.entries(next).filter(([, edit]) => isUnsaved(edit));
  if (unsaved.length) localStorage.setItem(SAVED, JSON.stringify(Object.fromEntries(unsaved)));
  else localStorage.removeItem(SAVED);
}

export const editKey = (repo: string, number: number) => `${repo}#${number}`;

/** What you typed and GitHub doesn't have yet. It survives a restart. */
export const pullEdits = {
  of: (key: string): Edit | undefined => edits()[key],
  /** Goes on with what was typed before, if anything was. Dropping it ends the edit. */
  start(key: string, now: Written) {
    const edit = edits()[key];
    if (!edit || !isUnsaved(edit)) keep({ ...edits(), [key]: { before: written(now), after: written(now) } });
  },
  write(key: string, text: Partial<Written>) {
    const edit = edits()[key];
    if (edit) keep({ ...edits(), [key]: { ...edit, after: { ...edit.after, ...text } } });
  },
  /** You have seen what is on GitHub now, so saving may replace it. */
  seen(key: string, now: Written) {
    const edit = edits()[key];
    if (edit) keep({ ...edits(), [key]: { ...edit, before: written(now) } });
  },
  drop(key: string) {
    const { [key]: _, ...rest } = edits();
    keep(rest);
  },
};

/** "description", "title" or both, for saying what couldn't be saved. */
export function changedPart({ before, after }: Edit): string {
  const title = before.title.trim() !== after.title.trim();
  const body = !sameText({ ...before, title: "" }, { ...after, title: "" });
  return title && body ? "title and description" : title ? "title" : "description";
}

/** Why a change didn't go through, for an account that can read the pull request but not change it. */
export function whyNot(error: unknown): string {
  const kind = (error as ListError | undefined)?.kind;
  if (kind === "offline") return "GitHub can't be reached";
  if (kind === "noAccess") return "Your account isn't allowed to";
  return explain(error).replace(/\.$/, "");
}

const DAY = 86_400_000;

function when(at: string, now: number) {
  const then = new Date(at);
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / DAY);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return timeAgo(then.getTime(), now);
}

export function reviewerLine(reviewer: Reviewer, now: number): string {
  const { name, state, at } = reviewer;
  if (state === "asked") return at ? `${name}, asked ${when(at, now)}` : `${name}, asked`;
  if (state === "approved") return `${name}, approved`;
  if (state === "changes") return `${name}, asked for changes`;
  if (state === "commented") return `${name}, commented`;
  return `${name}, review dismissed`;
}

export const personKey = (one: { id: string; team: boolean }) => (one.team ? `team:${one.id}` : one.id);

const personOf = (key: string) =>
  key.startsWith("team:") ? { id: key.slice(5), team: true } : { id: key, team: false };

/** The files most changed, which say best who knows this code. */
export const weightiest = (files: ChangedFile[]) =>
  files
    .filter((file) => file.status !== "A")
    .sort((a, b) => (b.added ?? 0) + (b.removed ?? 0) - (a.added ?? 0) - (a.removed ?? 0))
    .slice(0, 4)
    .map((file) => file.oldPath ?? file.path);

/** Who can be ticked: people on this pull request first, then those who know the files, then everyone. */
export function reviewerGroups(choices: Choices, reviewers: Reviewer[]): PickGroup[] {
  const here = new Map(reviewers.map((one) => [personKey(one), one]));
  const pickOf = (one: Choice): Pick => {
    const reviewed = here.get(personKey(one));
    const note = reviewed && reviewed.state !== "asked" ? "Ask again" : one.why;
    return { key: personKey(one), name: one.name, ...(note ? { note } : {}) };
  };
  const all = [...choices.suggested, ...choices.everyone];
  const known = new Map(all.map((one) => [personKey(one), one]));
  const first = reviewers.map((one) => pickOf(known.get(personKey(one)) ?? { ...one, why: null }));
  const rest = (list: Choice[]) => list.filter((one) => !here.has(personKey(one))).map(pickOf);
  return [
    { title: "Suggested", picks: [...first, ...rest(choices.suggested)] },
    { title: "Everyone", picks: rest(choices.everyone) },
  ].filter((group) => group.picks.length);
}

export const askedKeys = (reviewers: Reviewer[]) =>
  reviewers.filter((one) => one.state === "asked").map((one) => personKey(one));

/** What closing the menu sends: who to ask, and whose request to take back. */
export function reviewChanges(reviewers: Reviewer[], ticked: Set<string>) {
  const asked = new Set(askedKeys(reviewers));
  return {
    ask: [...ticked].filter((key) => !asked.has(key)).map(personOf),
    takeBack: [...asked].filter((key) => !ticked.has(key)).map(personOf),
  };
}

export function matching(groups: PickGroup[], typed: string): PickGroup[] {
  const wanted = typed.trim().toLowerCase();
  if (!wanted) return groups;
  return groups
    .map((group) => ({ ...group, picks: group.picks.filter((pick) => pick.name.toLowerCase().includes(wanted)) }))
    .filter((group) => group.picks.length);
}
