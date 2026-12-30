import { loadSavedModels } from "./models";
import { runningSubagents, sessionPhase } from "./phase";
import { isPaused, runs } from "./runs";
import { nextWakeup } from "./wakeupStore";
import { resetText } from "../usage/limits";

export { sessionFeature } from "./feature";
export { answerSetup, stopSetup } from "./prepareWorktree";
export { currentProject } from "./folderState";
export { projectFor, projectTone } from "./projects";
export { ProjectTile } from "./ProjectSwitcher";
export { SessionMenu, type MenuAction } from "./SessionMenu";
export { caretPlace, markAt, messageBox, shakeBox } from "./messageBox";
export type { Mark } from "./messageMarks";
export { projectSettings, startFolderOf } from "./projectSettings";
export type { HooksPlace } from "./heldBack";
export { modeLabel } from "./modes";
export { modelLabel } from "./models";
export type { StartInFolder, StartInWorktree } from "./startInWorktree";
export { setLoopsWait } from "./wakeupStore";
export { branchFromMessage, type Branches, type Worktree } from "./worktrees";
export {
  hasMatch,
  markedParts,
  sessionPlace,
  sessionTitle,
  timeAgo,
  type SearchHit,
  type SessionSummary,
} from "./history";

import type { SessionPhase } from "./phase";
export type { SessionPhase };
export const sessionIds = () => runs.ids();
export const sessionPhaseOf = (id: string): SessionPhase | null => {
  const phase = sessionPhase(runs.get(id));
  const next = phase?.kind === "done" ? nextWakeup(id) : null;
  if (!next) return phase;
  if (next.problem) return { kind: "failed", detail: next.problem };
  return { kind: "running", note: `Sleeping until ${resetText(next.at, Date.now())}`, sleeping: true };
};
export const sessionAsks = (id: string) => runs.needsYou(id);
export const sessionSleeping = (id: string) => !!nextWakeup(id);
export const settingUp = (id: string) => runs.get(id)?.setup?.status === "running";
export const sessionSubagents = (id: string) => runningSubagents(runs.get(id));
export const sessionLimit = (id: string) => {
  const wait = runs.get(id)?.wait;
  return wait?.kind === "limit" ? wait : null;
};
/** The exact model behind a choice such as "opus"; the default one without a choice. */
export const modelId = (chosen: string | null) =>
  loadSavedModels().find((model) => model.value === (chosen ?? "default"))?.resolvedModel ?? chosen ?? "";
export const sessionModel = (id: string) => runs.get(id)?.model ?? null;
export { createModelList } from "./modelList";
export { loadSavedModels, unusualModel } from "./models";
export { DEFAULT_EFFORT, effortLevel, effortLevels } from "./effort";
export { MODE_OPTIONS } from "./modes";
export type { EffortLevel, SessionMode } from "./protocol";
export { SessionOptions } from "./SessionOptions";
export { holdResumes, keepFixing } from "./resume";
/** The message a session works on, until it does something with it. */
export const sessionReading = (id: string) => {
  const last = runs.get(id)?.turns.at(-1);
  return last?.status === "running" && !last.items.length && !last.streaming ? last.prompt : null;
};
export { stopSession } from "./stopSession";
export { tellSession } from "./tellSession";
export { shareRoom } from "./linkedStore";
export { shownPrompt } from "./linkedText";
export { commentsMessage, type ReviewComment } from "./comments";
export const sessionPaused = (id: string) => isPaused(runs.get(id));
export const sessionFailure = (id: string) => runs.get(id)?.failure?.title;
export const sessionCost = (id: string) => runs.get(id)?.usage?.costUSD ?? null;
export { CHAT_KEYWORDS, ChatRows } from "./ChatRows";
export { MESSAGE_BOX_KEYWORDS, MessageBoxRows } from "./MessageBoxRows";
export { START_LABEL, START_NOTE, StartRow } from "./StartRow";
export { ARCHIVE_KEYWORDS, ArchiveRows } from "./ArchiveRows";
export { STYLE_KEYWORDS, StyleRow } from "./StyleRow";
export { formatCost } from "./usage";
export { Markdown } from "./Markdown";

export const sessionStatus = (id: string): "waiting" | "running" | null =>
  runs.needsYou(id) ? "waiting" : runs.running(id) ? "running" : null;
export { sessionPulls } from "./sessionPulls";
export { MOST_LINES } from "./terminalLines";
export { joined, keptInOwnWindow } from "./windows";
export { drafts } from "./drafts";
export { attachText, createTray } from "./attachmentTray";
export { firstMessage, turnsToExport as sessionTurns } from "./exporting";
export { AttachmentTray } from "./AttachmentTiles";
export { pastedName, quotedPath } from "./attachments";
export { createDrop } from "./fileDrop";
export { itemText } from "./mentionData";
export type { GithubItem } from "./mentions";
export type { Attachment } from "./protocol";
