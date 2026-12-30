import type { SessionMode } from "../session";
import type { Listed, Loop } from "./loops";

/** The fields of the dialog, as typed. */
export interface Draft {
  name: string;
  prompt: string;
  check: string;
  every: string;
  limited: boolean;
  from: string;
  to: string;
  budget: string;
  session: Loop["session"];
  atOnce: string;
  worktree: boolean;
  model: string;
  effort?: string;
  permissionMode: SessionMode | "";
  needs: { name: string; hours: string }[];
}

export const toDraft = (loop: Listed | null): Draft => ({
  name: loop?.name ?? "",
  prompt: loop?.prompt ?? "",
  check: loop?.check ?? "",
  every: String(loop?.every ?? 10),
  limited: !!loop?.hours,
  from: loop?.hours?.from ?? "08:00",
  to: loop?.hours?.to ?? "18:00",
  budget: loop?.budgetPerDay === undefined ? "" : String(loop.budgetPerDay),
  session: loop?.session ?? "new",
  atOnce: String(loop?.atOnce ?? 1),
  worktree: loop?.worktree ?? true,
  model: loop?.model ?? "",
  effort: loop?.effort,
  permissionMode: loop?.permissionMode ?? "",
  needs: (loop?.needs ?? []).map(({ name, lastsHours }) => ({ name, hours: String(lastsHours) })),
});

const number = (text: string) => (text.trim() ? Number(text.trim().replace(",", ".")) : NaN);

/** Reads a time such as 7:00 or 07.00. */
function time(text: string): string | null {
  const [, hour, minute] = /^(\d{1,2})[:.](\d{2})$/.exec(text.trim()) ?? [];
  return hour && Number(hour) < 24 && Number(minute) < 60 ? `${hour.padStart(2, "0")}:${minute}` : null;
}

export interface Problem {
  text: string;
  /** Nothing was filled in yet, which isn't worth pointing out at once. */
  empty?: boolean;
}
export type Problems = Partial<Record<"name" | "prompt" | "every" | "hours" | "budget" | "atOnce" | "needs", Problem>>;

const whole = (text: string, most: number) => {
  const value = number(text);
  return Number.isInteger(value) && value >= 1 && value <= most;
};

export function problemsOf(draft: Draft, others: readonly string[]): Problems {
  const found: Problems = {};
  const name = draft.name.trim();
  if (!name) found.name = { text: "Give it a name", empty: true };
  else if (others.some((other) => other.toLowerCase() === name.toLowerCase()))
    found.name = { text: `There is already a loop named “${name}”` };
  if (!draft.prompt.trim()) found.prompt = { text: "Say what Claude should do", empty: true };
  if (!whole(draft.every, 1440)) found.every = { text: "From 1 to 1440 minutes" };
  if (draft.limited) {
    const [from, to] = [time(draft.from), time(draft.to)];
    if (!from || !to) found.hours = { text: "Times such as 07:00" };
    else if (from === to) found.hours = { text: "Two different times" };
  }
  if (draft.budget.trim() && !(number(draft.budget) > 0)) found.budget = { text: "An amount above zero" };
  if (draft.session === "new" && !whole(draft.atOnce, 5)) found.atOnce = { text: "From 1 to 5" };
  const needs = draft.needs.filter((need) => need.name.trim());
  if (needs.some(({ hours }) => !(number(hours) > 0))) found.needs = { text: "Say how many hours each lasts" };
  else if (new Set(needs.map((need) => need.name.trim().toLowerCase())).size < needs.length)
    found.needs = { text: "Each needs its own name" };
  return found;
}

export const toLoop = (draft: Draft): Loop => ({
  name: draft.name.trim(),
  prompt: draft.prompt.trim(),
  ...(draft.check.trim() && { check: draft.check.trim() }),
  every: number(draft.every),
  ...(draft.limited && { hours: { from: time(draft.from)!, to: time(draft.to)! } }),
  ...(draft.budget.trim() && { budgetPerDay: number(draft.budget) }),
  session: draft.session,
  atOnce: draft.session === "new" ? number(draft.atOnce) : 1,
  worktree: draft.worktree,
  ...(draft.model && { model: draft.model }),
  ...(draft.effort && { effort: draft.effort }),
  ...(draft.permissionMode && { permissionMode: draft.permissionMode }),
  needs: draft.needs
    .filter((need) => need.name.trim())
    .map(({ name, hours }) => ({ name: name.trim(), lastsHours: number(hours) })),
});
