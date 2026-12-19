export interface Checkpoint {
  id: string;
  prompt: string;
  at: number;
  files: number;
}

export interface Checkpoints {
  checkpoints: Checkpoint[];
  nowFiles: number;
}

export interface GoingBack {
  path: string;
  status: string;
  added: number | null;
  removed: number | null;
}

export interface Placed {
  number: number;
  checkpoint: Checkpoint;
}

/**
 * Each checkpoint is taken just before a message goes out, so it belongs above the turn with that
 * prompt. Turns from before checkpoints existed have none; matching from the newest end keeps an
 * old turn with the same words from taking a new checkpoint.
 */
export function placeCheckpoints(
  turns: readonly { id: string; prompt: string }[],
  checkpoints: readonly Checkpoint[],
): Map<string, Placed> {
  const placed = new Map<string, Placed>();
  let turn = turns.length - 1;
  for (let index = checkpoints.length - 1; index >= 0 && turn >= 0; index--) {
    const checkpoint = checkpoints[index];
    let found = turn;
    while (found >= 0 && turns[found].prompt.trim() !== checkpoint.prompt.trim()) found--;
    if (found < 0) continue;
    placed.set(turns[found].id, { number: index + 1, checkpoint });
    turn = found - 1;
  }
  return placed;
}

export type RewindChoice = "both" | "code" | "conversation";

export const rewindLabel = (number: number) => `Before rewinding to checkpoint ${number}`;

/**
 * Rewinding the conversation to a checkpoint drops the turn it was taken before and every later
 * one, so the chat continues from the end of the turn before. Returns why it can't, otherwise.
 */
export function conversationCut(
  turns: readonly { id: string; lastUuid?: string }[],
  placed: ReadonlyMap<string, Placed>,
  checkpointId: string,
): { keep: number; resumeAt: string } | { reason: string } {
  const index = turns.findIndex((turn) => placed.get(turn.id)?.checkpoint.id === checkpointId);
  if (index < 0) return { reason: "This checkpoint isn't tied to a message in this chat." };
  if (index === 0) return { reason: "Nothing in the chat comes before the first message." };
  const resumeAt = turns[index - 1].lastUuid;
  if (!resumeAt) return { reason: "Couldn't find where the earlier reply ends." };
  return { keep: index, resumeAt };
}

export function clockTime(at: number, now = Date.now()): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === new Date(now).toDateString()) return time;
  return `${date.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

export function filesChanged(files: number): string {
  if (!files) return "no changes";
  return `${files} ${files === 1 ? "file" : "files"}`;
}

export function markerText({ number, checkpoint }: Placed, now = Date.now()): string {
  const parts = [`Checkpoint ${number}`];
  if (number > 1) parts.push(filesChanged(checkpoint.files));
  parts.push(clockTime(checkpoint.at, now));
  return parts.join(" · ");
}
