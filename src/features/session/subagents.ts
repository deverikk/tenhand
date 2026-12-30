import { noticesIn, tagged } from "../../../sidecar/src/turns.ts";
import { blockedBy } from "./blocked";
import type { Outcome } from "./history";
import { applyMessage, applySaved, finishTurn, newTurn, turnsFromHistory, type Turn, type TurnItem } from "./messages";
import { permissionKind, permissionTitle } from "./permissions";
import type { HistoryMessage, PermissionRequest, SavedSubagent, SDKMessage } from "./protocol";
import type { ToolCall, ToolStatus } from "./ToolCard";
import { cardLabel, clockOf, errorText, kindOf, tookText } from "./toolFacts";
import { isSubagentTool } from "./tools";

export interface Subagent {
  /** What it did, kept like a turn of the session itself. */
  work: Turn;
  taskId?: string;
  /** Claude carries on without waiting for it. */
  background?: boolean;
  /** You asked for it to be stopped. */
  stopping?: boolean;
  ms?: number;
  error?: string;
  /** Its transcript is gone, so only its result is known. */
  lost?: boolean;
}

const HANDBACK = "SubagentHandback";

const text = (value: unknown) => (typeof value === "string" ? value : "");
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

type SubagentCall = ToolCall & { name: "Agent" | "Task" };

export const isSubagent = (item: TurnItem): item is SubagentCall => item.kind === "tool" && isSubagentTool(item.name);

export const statusOf = (tool: ToolCall): ToolStatus =>
  tool.agent && tool.status !== "stopped" ? tool.agent.work.status : tool.status;

export const helpersOf = (tool: ToolCall): ToolCall[] => tool.agent?.work.items.filter(isSubagent) ?? [];

/** Every subagent in the turns, each followed by the ones it started itself. */
export const subagentsIn = (turns: readonly Turn[]): ToolCall[] =>
  turns.flatMap((turn) =>
    turn.items.filter(isSubagent).flatMap((tool) => [tool, ...(tool.agent ? subagentsIn([tool.agent.work]) : [])]),
  );

/** The turns with the work of every subagent in them. */
export const withSubagents = (turns: readonly Turn[]): Turn[] => [
  ...turns,
  ...subagentsIn(turns).flatMap(({ agent }) => agent?.work ?? []),
];

export const workingIn = (turns: readonly Turn[]) => subagentsIn(turns).filter((tool) => statusOf(tool) === "running");

function settle(tool: ToolCall, status: Exclude<ToolStatus, "running">, ms?: number, error?: string) {
  const agent = tool.agent;
  if (!agent || agent.work.status !== "running") return;
  const ended = agent.stopping ? "stopped" : status;
  finishTurn(agent.work, ended);
  if (ms !== undefined) agent.ms = ms;
  if (ended === "failed" && error) agent.error = error;
}

const sinceStart = (tool: ToolCall) => Date.now() - (tool.agent?.work.startedAt ?? Date.now());

/** Whatever was still at work when Claude Code ended is over too. */
export function endSubagents(turns: Turn[], status: Exclude<ToolStatus, "running">) {
  for (const tool of workingIn(turns)) settle(tool, status, sinceStart(tool));
}

const launchedInBackground = (output: string | undefined) => /^Async agent launched/.test(output ?? "");

function answered(turns: Turn[], message: Extract<SDKMessage, { type: "user" }>) {
  const { content } = message.message;
  if (typeof content === "string") return;
  const result = isRecord(message.tool_use_result) ? message.tool_use_result : {};
  for (const block of content) {
    if (block.type !== "tool_result") continue;
    const tool = subagentsIn(turns).find(({ id }) => id === block.tool_use_id);
    if (!tool?.agent) continue;
    if (launchedInBackground(tool.output)) {
      tool.agent.background = true;
      tool.agent.taskId ??= text(result.agentId) || /^agentId: (\S+)/m.exec(tool.output ?? "")?.[1];
      continue;
    }
    const took = typeof result.totalDurationMs === "number" ? result.totalDurationMs : sinceStart(tool);
    settle(tool, block.is_error ? "failed" : "done", took, errorText(tool.output));
  }
}

const ENDED = { completed: "done", failed: "failed", stopped: "stopped", killed: "stopped" } as const;

function followTask(turns: Turn[], message: Extract<SDKMessage, { type: "system" }>) {
  if (
    message.subtype !== "task_started" &&
    message.subtype !== "task_updated" &&
    message.subtype !== "task_notification"
  )
    return;
  const toolId = "tool_use_id" in message ? message.tool_use_id : undefined;
  const tool = subagentsIn(turns).find(({ id, agent }) => id === toolId || agent?.taskId === message.task_id);
  const agent = tool?.agent;
  if (!agent) return;
  if (message.subtype === "task_started") {
    agent.taskId = message.task_id;
    agent.background = message.is_backgrounded ?? agent.background;
    Object.assign(agent.work, { status: "running", startedAt: Date.now() });
    Object.assign(agent, { stopping: false, ms: undefined, error: undefined });
  } else if (message.subtype === "task_updated") {
    const { status, is_backgrounded, error } = message.patch;
    agent.background = is_backgrounded ?? agent.background;
    if (status && status in ENDED) settle(tool, ENDED[status as keyof typeof ENDED], sinceStart(tool), error);
  } else {
    settle(tool, ENDED[message.status], message.usage?.duration_ms ?? sinceStart(tool), message.summary);
  }
}

function block(turns: Turn[], message: Extract<SDKMessage, { subtype: "permission_denied" }>) {
  for (const { items } of withSubagents(turns)) {
    const tool = items.find((item): item is ToolCall => item.kind === "tool" && item.id === message.tool_use_id);
    if (tool) return void (tool.blocked = blockedBy(message));
  }
}

/** Puts a message where it belongs: with the subagent it is from, else in the latest turn. */
export function applyToTurns(turns: Turn[], message: SDKMessage, cwd: string) {
  if (message.type === "system" && message.subtype === "permission_denied") return block(turns, message);
  const from = "parent_tool_use_id" in message ? message.parent_tool_use_id : null;
  const turn = from ? subagentsIn(turns).find(({ id }) => id === from)?.agent?.work : turns.at(-1);
  if (turn) applyMessage(turn, message, cwd);
  if (message.type === "user") answered(turns, message);
  else if (message.type === "system") followTask(turns, message);
}

interface Notice {
  status: keyof typeof ENDED;
  ms?: number;
  summary: string;
}

/** What Claude Code told Claude when a background task ended, by the step that started it. */
export function endNotices(messages: HistoryMessage[]): Map<string, Notice> {
  const notices = new Map<string, Notice>();
  for (const note of messages.flatMap(noticesIn)) {
    const status = tagged(note, "status");
    if (!(status in ENDED)) continue;
    const ms = Number(tagged(note, "duration_ms")) || undefined;
    notices.set(tagged(note, "tool-use-id"), {
      status: status as Notice["status"],
      summary: tagged(note, "summary"),
      ...(ms && { ms }),
    });
  }
  return notices;
}

export interface SavedHistory {
  messages: HistoryMessage[];
  subagents?: SavedSubagent[];
  /** Where to look for how background tasks ended, when these messages are only a part. */
  notices?: HistoryMessage[];
}

/** A session's turns as they were saved, with what its subagents did. */
export function savedTurns(
  { messages, subagents = [], notices: told = messages }: SavedHistory,
  cwd: string,
  outcome: Outcome | null,
  until?: string | null,
): Turn[] {
  const turns = turnsFromHistory(messages, cwd, outcome, until);
  let left = subagents;
  // A subagent's helpers only have a place once its own steps are there.
  while (left.length) {
    const tools = new Map(subagentsIn(turns).map((tool) => [tool.id, tool]));
    const next = left.filter((saved) => {
      const tool = tools.get(saved.toolId);
      if (!tool) return true;
      const work = newTurn("");
      for (const message of saved.messages) applySaved(work, message, cwd);
      tool.agent = { work, taskId: saved.taskId, ms: saved.ms };
      return false;
    });
    if (next.length === left.length) break;
    left = next;
  }
  const notices = endNotices(told);
  const unfinished = new Set(subagents.flatMap(({ toolId, finished }) => (finished ? [] : [toolId])));
  for (const tool of subagentsIn(turns)) {
    const notice = notices.get(tool.id);
    if (tool.agent && !tool.agent.taskId) tool.agent.lost = true;
    if (launchedInBackground(tool.output) && tool.agent) tool.agent.background = true;
    if (notice) settle(tool, ENDED[notice.status], notice.ms, notice.summary);
    else if (tool.status === "failed") settle(tool, "failed", undefined, errorText(tool.output));
    else settle(tool, unfinished.has(tool.id) ? "stopped" : "done");
  }
  return turns;
}

/** The turns of a part that isn't loaded, with little in them. What their subagents did is there once it is. */
export function outlinedTurns(outline: HistoryMessage[], notices: HistoryMessage[], cwd: string): Turn[] {
  const turns = savedTurns({ messages: outline, notices }, cwd, null);
  for (const { agent } of subagentsIn(turns)) if (agent) agent.lost = false;
  return turns;
}

/** The command a step ran, whoever ran it. */
export function commandOf(turns: readonly Turn[], toolId: string | undefined): string | undefined {
  if (!toolId) return undefined;
  for (const turn of withSubagents(turns)) {
    const step = turn.items.find((item) => item.kind === "tool" && item.id === toolId);
    if (step?.kind === "tool") return text(step.input?.command) || undefined;
  }
  return undefined;
}

const stepsOf = (tool: ToolCall) =>
  (tool.agent?.work.items ?? []).filter((item): item is ToolCall => item.kind === "tool" && item.name !== HANDBACK);

const withoutTrailer = (output: string) =>
  output.replace(/\s*(?:agentId: \S+ \(use SendMessage|<usage>)[\s\S]*$/, "").trim();

/** What it told Claude in the end. */
export function reportOf(tool: ToolCall): string {
  const items = tool.agent?.work.items ?? [];
  const handed = items.filter((item) => item.kind === "tool" && item.name === HANDBACK).at(-1);
  if (handed?.kind === "tool" && text(handed.input?.message)) return text(handed.input?.message);
  const said = items.filter((item) => item.kind === "text").at(-1);
  if (said?.kind === "text") return said.text;
  if (statusOf(tool) !== "done" || launchedInBackground(tool.output)) return "";
  return withoutTrailer(tool.output ?? "");
}

/** Everything it did, without the step that only hands its report over. */
export const workItems = (tool: ToolCall): TurnItem[] =>
  (tool.agent?.work.items ?? []).filter((item) => item.kind !== "tool" || item.name !== HANDBACK);

/** Its steps alone, for the card in the chat. */
export const stepItems = (tool: ToolCall): TurnItem[] => stepsOf(tool);

const counted = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;
export const subagentCount = (count: number) => counted(count, "subagent");

const DOING: Partial<Record<ReturnType<typeof kindOf>, string>> = {
  read: "Reading",
  edit: "Editing",
  search: "Searching",
  page: "Reading",
};

function doing(tool: ToolCall): string {
  const step = stepsOf(tool).at(-1);
  if (!step) return "Starting";
  const kind = kindOf(step.name);
  if (kind === "web") return "Searching the web";
  if (kind === "command") return step.summary || "Running a command";
  if (DOING[kind]) return `${DOING[kind]} ${step.summary}`.trim();
  return step.summary ? `${cardLabel(step.name)}: ${step.summary}` : cardLabel(step.name);
}

function did(tool: ToolCall): string {
  const steps = stepsOf(tool);
  if (!steps.length) return "";
  const read = steps.every((step) => step.name === "Read");
  return read ? `${counted(steps.length, "file")} read` : counted(steps.length, "step");
}

export function requestOf(tool: ToolCall, requests: readonly PermissionRequest[]): PermissionRequest | undefined {
  if (statusOf(tool) !== "running") return undefined;
  const own = tool.agent?.taskId;
  return (
    requests.find((request) => own !== undefined && request.taskId === own) ??
    helpersOf(tool)
      .map((helper) => requestOf(helper, requests))
      .find(Boolean)
  );
}

function wants(request: PermissionRequest, cwd: string): string {
  if (permissionKind(request.toolName) === "command" && text(request.input.command)) {
    return `Wants to run ${text(request.input.command).split("\n")[0]}`;
  }
  return permissionTitle(request, cwd).replace(/^Claude (\w)/, (_, first: string) => first.toUpperCase());
}

const firstLine = (reason: string) =>
  reason
    .trim()
    .replace(/^Agent ".*?" failed:?\s*/, "")
    .split("\n")[0]
    .replace(/\.$/, "");

const CARRIED_ON = " · the session carried on";

/** What stands under a subagent's name. */
export function subagentLine(tool: ToolCall, now: number, cwd: string, request?: PermissionRequest): string {
  const { agent } = tool;
  if (request) return wants(request, cwd);
  const took = agent?.ms === undefined ? "" : tookText(agent.ms);
  switch (statusOf(tool)) {
    case "running": {
      if (agent?.stopping) return "Stopping…";
      const helpers = helpersOf(tool).length;
      const what = helpers ? `${subagentCount(helpers)} of its own` : doing(tool);
      return agent ? `${what} · ${clockOf(now - agent.work.startedAt)}` : what;
    }
    case "stopped":
      return ["Stopped", agent?.stopping && "by you", took && `after ${took}`].filter(Boolean).join(" ");
    case "failed": {
      const reason = firstLine(agent?.error ?? "");
      return reason ? `Failed: ${reason}${CARRIED_ON}` : ["Failed", took].filter(Boolean).join(" · ");
    }
    case "done":
      if (agent?.lost) return "Result saved, steps weren't";
      return ["Done", did(tool), took].filter(Boolean).join(" · ");
  }
}

/** The names from the subagent Claude started down to the one that asks. */
export function askedBy(turns: readonly Turn[], request: PermissionRequest): string[] {
  if (!request.taskId) return [];
  const search = (tools: ToolCall[]): string[] | null => {
    for (const tool of tools) {
      if (tool.agent?.taskId === request.taskId) return [subagentName(tool)];
      const below = search(helpersOf(tool));
      if (below) return [subagentName(tool), ...below];
    }
    return null;
  };
  return search(turns.flatMap((turn) => turn.items.filter(isSubagent))) ?? [];
}

export const subagentName = (tool: ToolCall) => tool.summary || "Subagent";

const TOGETHER = 4;

/** Subagents started in one go, by the first of them, when there are too many to show each. */
export function startedTogether(items: readonly TurnItem[]): Map<string, ToolCall[]> {
  const groups = new Map<string, ToolCall[]>();
  let group: ToolCall[] = [];
  const close = () => {
    if (group.length > TOGETHER) groups.set(group[0].id, group);
    group = [];
  };
  for (const item of items) {
    if (isSubagent(item)) group.push(item);
    else if (item.kind !== "hook" && item.kind !== "note") close();
  }
  close();
  return groups;
}

const SHOWN_WORKING = 2;

export interface Together {
  asking: ToolCall[];
  working: ToolCall[];
  more: ToolCall[];
  ended: ToolCall[];
}

export function sortTogether(tools: ToolCall[], requests: readonly PermissionRequest[]): Together {
  const asking = tools.filter((tool) => requestOf(tool, requests));
  const working = tools.filter((tool) => statusOf(tool) === "running" && !asking.includes(tool));
  return {
    asking,
    working: working.slice(0, SHOWN_WORKING),
    more: working.slice(SHOWN_WORKING),
    ended: tools.filter((tool) => statusOf(tool) !== "running"),
  };
}

export function endedText(tools: ToolCall[]): string {
  const count = (status: ToolStatus) => tools.filter((tool) => statusOf(tool) === status).length;
  return [
    count("done") && `${count("done")} done`,
    count("failed") && `${count("failed")} failed`,
    count("stopped") && `${count("stopped")} stopped`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export interface OverviewRow {
  tool: ToolCall;
  depth: number;
  request?: PermissionRequest;
}

export interface Overview {
  asking: OverviewRow[];
  working: OverviewRow[];
  ended: OverviewRow[];
}

function familyOf(tool: ToolCall, requests: readonly PermissionRequest[], depth = 0): OverviewRow[] {
  const taskId = statusOf(tool) === "running" ? tool.agent?.taskId : undefined;
  const request = taskId ? requests.find((one) => one.taskId === taskId) : undefined;
  return [{ tool, depth, request }, ...helpersOf(tool).flatMap((helper) => familyOf(helper, requests, depth + 1))];
}

/** Every subagent of a session, each family kept together under what matters most in it. */
export function overviewOf(turns: readonly Turn[], requests: readonly PermissionRequest[]): Overview {
  const overview: Overview = { asking: [], working: [], ended: [] };
  for (const tool of turns.flatMap((turn) => turn.items.filter(isSubagent))) {
    const family = familyOf(tool, requests);
    const place = family.some(({ request }) => request)
      ? "asking"
      : family.some((row) => statusOf(row.tool) === "running")
        ? "working"
        : "ended";
    overview[place].push(...family);
  }
  return overview;
}

export function overviewText({ asking, working, ended }: Overview): { count: string; rest: string } {
  const all = [...asking, ...working, ...ended];
  const count = subagentCount(all.length);
  if (all.length < 2) return { count, rest: "" };
  const needs = all.filter(({ request }) => request).length;
  const busy = all.filter(({ tool, request }) => statusOf(tool) === "running" && !request).length;
  if (!needs && !busy) return { count, rest: ` · ${endedText(all.map(({ tool }) => tool))}` };
  return { count, rest: `${busy ? ` · ${busy} working` : ""}${needText(needs)}` };
}

export const overviewLine = (...about: Parameters<typeof subagentLine>) =>
  subagentLine(...about).replace(CARRIED_ON, "");

const needText = (count: number) => (count ? ` · ${count} ${count === 1 ? "needs" : "need"} you` : "");

export const workingLabel = (working: number, asking: number) => `${subagentCount(working)}${needText(asking)}`;
