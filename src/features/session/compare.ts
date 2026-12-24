import { clockTime, type Checkpoint, type Checkpoints } from "./checkpoints";
import { filesText, type Changes } from "./review";

/** What Review compares. Everything but "all" is only a part of the work, and says so. */
export type Scope = { kind: "all" } | { kind: "turn" } | { kind: "uncommitted" } | ({ kind: "checkpoints" } & Picked);

export interface Picked {
  from: Checkpoint;
  /** Missing when it's compared with the files as they are now. */
  to?: Checkpoint;
}

export interface ScopedChanges extends Changes {
  scope: Scope;
  /** The checkpoints that were compared, unless git's own commits were. */
  between?: { from: string; to?: string };
}

/** Tenhand also takes a checkpoint before it changes files itself; no turn starts there. */
const OWN_CHECKPOINT = /^Before (rewinding to checkpoint \d+|discarding .+)$/;

export const turnStart = (checkpoints: readonly Checkpoint[]): Checkpoint | undefined =>
  [...checkpoints].reverse().find((checkpoint) => !OWN_CHECKPOINT.test(checkpoint.prompt.trim()));

/** Known without comparing only when nothing but the turn itself came after its checkpoint. */
export function turnFiles({ checkpoints, nowFiles }: Checkpoints): number | null {
  const start = turnStart(checkpoints);
  return start && start === checkpoints.at(-1) ? nowFiles : null;
}

/** Changes that end somewhere in the past aren't on disk anymore, so there's no line to act on. */
export const endsNow = (scope: Scope) => scope.kind !== "checkpoints" || !scope.to;

export const canDiscardIn = (scope: Scope) => scope.kind === "all" || scope.kind === "uncommitted";

export function scopeText(scope: Scope): string {
  if (scope.kind === "turn") return "Only the last turn";
  if (scope.kind === "uncommitted") return "Only what isn't committed yet";
  if (scope.kind === "checkpoints")
    return `${clockTime(scope.from.at)} to ${scope.to ? clockTime(scope.to.at) : "now"}`;
  return "Everything";
}

export const partText = (changes: ScopedChanges) => `${scopeText(changes.scope)} · ${filesText(changes.files.length)}`;

export function emptyText(scope: Scope): string {
  if (scope.kind === "turn") return "The last turn didn't change any files.";
  if (scope.kind === "uncommitted") return "Everything here is already committed.";
  return "The files are the same at both points.";
}

export const NOW = "now";

/** Up to two picks; a third one replaces the one picked last. */
export function togglePick(picks: readonly string[], id: string): string[] {
  if (picks.includes(id)) return picks.filter((pick) => pick !== id);
  return picks.length < 2 ? [...picks, id] : [picks[0], id];
}

/** Puts two picks in order, whichever was clicked first. */
export function pickedPair(checkpoints: readonly Checkpoint[], picks: readonly string[]): Picked | null {
  if (picks.length !== 2) return null;
  const order = (id: string) => (id === NOW ? checkpoints.length : checkpoints.findIndex((one) => one.id === id));
  const [first, last] = [...picks].sort((a, b) => order(a) - order(b)).map((id) => checkpoints[order(id)]);
  return first ? { from: first, to: last } : null;
}
