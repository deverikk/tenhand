import type {
  EffortLevel,
  FastModeDisabledReason,
  FastModeState,
  ModelInfo,
  PermissionMode,
  PermissionUpdate,
  SDKMessage,
  SDKSessionInfo,
  SessionMessage,
} from "@anthropic-ai/claude-agent-sdk";

export type {
  EffortLevel,
  FastModeDisabledReason,
  FastModeState,
  PermissionMode,
  PermissionUpdate,
  SDKMessage,
  SessionMessage,
};

export const PROTOCOL_VERSION = 42;

export const SESSION_MODES = ["default", "acceptEdits", "plan", "auto"] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const satisfies readonly EffortLevel[];

export type PermissionDecision = "allow" | "deny";

/** What a session may use and spend, besides its model, effort and mode. */
export interface SessionOptions {
  /** Folders Claude may use besides the session's own. */
  folders: string[];
  /** Takes over while the session's model is overloaded. */
  fallbackModel: string | null;
  fastMode: boolean;
  /** In US dollars, for everything the session has cost since its first message. */
  limit: number | null;
  /** How Claude writes. Null is what Claude Code's own settings say. */
  outputStyle: string | null;
}

/** Whose Claude Code sign-in a command uses. */
export interface Account {
  id: string;
  /** Its own Claude Code folder; the account Claude Code uses by itself has none here. */
  folder?: string;
  /** Where the plugins are that all accounts share. */
  plugins?: string;
}

export type Command = Work & { account?: Account };

type Work =
  | {
      type: "session.start";
      sessionId: string;
      cwd: string;
      /** Where the code to change is, when the session doesn't start there. */
      workFolder?: string;
      /** Empty when only attachments are sent. */
      prompt: string;
      attachments?: Attachment[];
      /** Where the session's attachments are kept, which Claude may read. */
      attachmentsFolder?: string;
      resume?: boolean;
      permissionMode?: SessionMode;
      model?: string;
      effort?: EffortLevel;
      port?: number;
      resumeAt?: string;
      withoutConnectors?: string[];
      /** The project's variables and what its connectors need, by name. */
      keys?: Record<string, string>;
      /** Every hook, as Claude Code can't leave out only the project's. */
      withoutHooks?: boolean;
      /** A turn that fixes a pull request by itself: it may spend this much, and can't push or use GitHub. */
      fixing?: { budget: number };
      options?: SessionOptions;
      /** What the session has cost before this run, in US dollars. */
      spent?: number;
      /** Ask for a suggested next message after each reply, which uses tokens. */
      suggest?: boolean;
      /** A loop started the session, so it can report back to it. */
      loop?: boolean;
      /** The user started the session, so it may start others. */
      startsSessions?: boolean;
      /** A run that isn't kept as a session, such as trying out a skill. */
      trial?: { withoutUserSettings: boolean };
    }
  | {
      type: "context.read";
      /** Names the answer; also the session to read, when it runs or `resume` is set. */
      sessionId: string;
      cwd: string;
      resume?: boolean;
      resumeAt?: string;
      model?: string;
      withoutConnectors?: string[];
      /** The project's variables and what its connectors need, by name. */
      keys?: Record<string, string>;
      /** A connector to connect again first. A session that isn't running does that anyway. */
      reconnect?: string;
    }
  | { type: "session.stop"; sessionId: string }
  | { type: "session.stopTask"; sessionId: string; taskId: string }
  | {
      type: "task.output";
      sessionId: string;
      taskId: string;
      /** How many bytes to read from its end. */
      most: number;
      /** The size at the last reading; nothing is answered while it is the same. */
      known?: number;
    }
  | { type: "session.queue"; sessionId: string; messages: WaitingMessage[] }
  | {
      type: "session.history";
      sessionId: string;
      cwd: string;
      /** How many messages one part may have. Without it, all of them come at once. */
      limit?: number;
      /** Asks for the part that ends where an earlier answer began. */
      before?: string;
      /** Where a rewound conversation goes on, so nothing after it counts. */
      until?: string;
    }
  | { type: "session.rename"; sessionId: string; title: string }
  | { type: "session.delete"; sessionId: string }
  | { type: "session.setMode"; sessionId: string; mode: SessionMode }
  | { type: "session.setModel"; sessionId: string; model: string }
  | { type: "session.setEffort"; sessionId: string; effort: EffortLevel | null }
  | { type: "session.setOptions"; sessionId: string; options: SessionOptions }
  | { type: "sessions.list" }
  | { type: "sessions.index"; sessions: { sessionId: string; cwd: string }[] }
  | { type: "models.list" }
  | { type: "commands.list"; cwd: string }
  | { type: "plan.usage" }
  | {
      type: "handoff.draft";
      requestId: string;
      sessionId: string;
      cwd: string;
      model?: string;
      resumeAt?: string;
      keys?: Record<string, string>;
      /** What the session has cost so far. */
      spent: number;
    }
  | { type: "handoff.stop"; requestId: string }
  | { type: "commit.draft"; requestId: string; cwd: string; diff: string; recent: string[] }
  | {
      type: "review.start";
      sessionId: string;
      cwd: string;
      files: ReviewFile[];
      /** What was pointed out before, so it isn't said twice. */
      known: { file: string; line: number; title: string }[];
      lookFor?: string;
      model?: string;
      /** What a pull request from someone else says about itself. */
      about?: { title: string; body: string };
    }
  | { type: "review.stop"; sessionId: string }
  | {
      type: "connectors";
      requestId: string;
      cwd: string;
      withoutConnectors?: string[];
      keys?: Record<string, string>;
      ask: ConnectorAsk;
    }
  | { type: "skill.draft"; requestId: string; cwd: string; kind: "skill" | "agent"; need: string }
  | {
      type: "pull.draft";
      requestId: string;
      cwd: string;
      title: string;
      task: string;
      log: string;
      diff: string;
      examples: string[];
      /** The repository's own template, to fill in instead of following the examples. */
      template?: string;
      /** The description it has now, to bring up to date. */
      current?: string;
    }
  | {
      type: "permission.respond";
      sessionId: string;
      requestId: string;
      decision: PermissionDecision;
      input?: Record<string, unknown>;
      always?: boolean;
      /** A folder to give the session along with the answer. */
      folder?: string;
      reason?: string;
    }
  | { type: "artifacts.kept"; requestId: string }
  /** `ask` is something the user has to allow first. */
  | { type: "preview.respond"; requestId: string; text?: string; image?: string; ask?: PreviewAsk; error?: string }
  /** `ask` names a terminal that the user has to allow first. */
  | { type: "terminal.respond"; requestId: string; text?: string; ask?: string; error?: string }
  /** `ask` is a saved command, and `read` a terminal, that the user has to allow first. */
  | { type: "command.respond"; requestId: string; text?: string; ask?: AskedCommand; read?: string; error?: string }
  /** `ask` is what to ask the user first: where the sessions will work, or the title of the one to write to. */
  | { type: "sessions.respond"; requestId: string; text?: string; ask?: string; error?: string };

/** Something typed as `/name`: a command or a skill. */
export interface CommandOption {
  name: string;
  description: string;
  /** What it wants after its name, such as `<file>`. */
  hint: string;
  aliases: string[];
  /** Comes with Claude Code. */
  builtin: boolean;
}

export type ReviewSide = "old" | "new";

export interface ReviewFile {
  path: string;
  oldPath?: string;
  status: "A" | "M" | "D" | "R";
  patch: string;
}

export interface ReviewRemark {
  file: string;
  side: ReviewSide;
  line: number;
  endLine: number;
  snippet: string;
  title: string;
  detail: string;
  importance: "high" | "medium" | "low";
}

/** `user` is every project, `local` this one for only you, `project` everyone who has it. */
export type ConnectorScope = "user" | "local" | "project";

export interface KeptConnector {
  name: string;
  scope: ConnectorScope;
  config: Record<string, unknown>;
}

/** `others` are left out, so only the one asked about starts. */
export type ConnectorAsk =
  | { kind: "read"; only?: string | null; others: string[] }
  | { kind: "test"; name: string; config: Record<string, unknown> }
  | { kind: "turn"; name: string; on: boolean; others: string[] }
  | ({ kind: "save"; before?: Pick<KeptConnector, "name" | "scope"> | null } & KeptConnector)
  | { kind: "remove"; name: string; scope: ConnectorScope };

export interface ConnectorTool {
  /** Its name in rules. */
  id: string;
  name: string;
  description?: string;
  readOnly?: boolean;
  destructive?: boolean;
}

export interface ConnectorState {
  name: string;
  status: "connected" | "failed" | "needs-auth" | "pending" | "disabled";
  error?: string;
  /** A ConnectorScope, or where else it came from, such as `plugin` and `claudeai`. */
  scope: string;
  address?: string;
  tookMs?: number;
  /** What it adds to every message. */
  tokens: number;
  /** The same if all its tools were loaded. */
  allTokens: number;
  tools: ConnectorTool[];
}

/** `project` is a file Claude works on where it is; the others are the app's own copies. */
export type AttachmentKind = "image" | "file" | "project" | "text";

export interface Attachment {
  kind: AttachmentKind;
  name: string;
  path: string;
  /** A few words on what it is, such as its size. */
  about?: string;
}

/** `midTurn` marks a message Claude read while it worked, which belongs to the turn it was working on. */
export type HistoryMessage = SessionMessage & {
  midTurn?: boolean;
  attachments?: Attachment[];
  timestamp?: string;
  /** When the conversation was shortened, on the entry that marks it. */
  at?: number;
  /** What Claude went on with from there. */
  summary?: string;
};

/** A session's messages, or as many of the newest whole turns as fit. */
export interface HistoryPart {
  messages: HistoryMessage[];
  /** There is more before these messages. */
  earlier?: {
    /** Asks for the part before this one. */
    cursor: string;
    /** Those turns with little in them, only with the newest part. */
    outline?: HistoryMessage[];
    /** What was said anywhere in the session about background tasks that ended, only with the newest part. */
    notices?: HistoryMessage[];
  };
}

export type HookResponse = Extract<SDKMessage, { subtype: "hook_response" }> & { ms?: number };
export type MemoryRecall = Extract<SDKMessage, { subtype: "memory_recall" }>;

export interface TaskOutput {
  text: string;
  /** Of all its output, in bytes. */
  size: number;
  /** Earlier output was left out. */
  cut: boolean;
}

/** A subagent's own transcript, in a session that is opened again. */
export interface SavedSubagent {
  taskId: string;
  /** The step that started it. */
  toolId: string;
  messages: SessionMessage[];
  finished: boolean;
  ms?: number;
}

/** A message the user sent while Claude works, waiting to be read. */
export interface WaitingMessage {
  id: string;
  text: string;
  attachments?: Attachment[];
}

export interface MessagesRead {
  sessionId: string;
  messageIds: string[];
  text: string;
  attachments?: Attachment[];
  /** Read after a reply had ended, so it opens the next turn instead of joining this one. */
  ownTurn: boolean;
}

export type PermissionReply = Omit<
  Extract<Command, { type: "permission.respond" }>,
  "type" | "sessionId" | "requestId"
>;

export const PREVIEW_ACTIONS = [
  "open",
  "screenshot",
  "zoom",
  "read",
  "wait",
  "problems",
  "size",
  "click",
  "type",
  "press",
  "scroll",
  "drag",
  "eval",
] as const;
export type PreviewAction = (typeof PREVIEW_ACTIONS)[number];

/** What the user allows on a website: using it at all, one step on it, or one script. */
export interface PreviewAsk {
  kind: "site" | "act" | "script";
  /** Its scheme, host and port. */
  origin: string;
  /** The step in the page's own words, such as the button it clicks. */
  what?: string;
}

/** The user's yes. Only a site's can be for the whole project. */
export type PreviewGrant = PreviewAsk & { project?: boolean };

/** Claude asking the app to use the session's preview pane. */
export interface PreviewRequest {
  sessionId: string;
  requestId: string;
  action: PreviewAction;
  args: Record<string, unknown>;
  mode: PermissionMode;
  granted: PreviewGrant[];
}

export type PreviewReply = Omit<Extract<Command, { type: "preview.respond" }>, "type" | "requestId">;

/** Claude asking for the user's own terminals: which there are, or the end of one. */
export interface TerminalRequest {
  sessionId: string;
  requestId: string;
  action: "list" | "read";
  terminal?: string;
  lines?: number;
  /** The user said yes: to this one look, or to every one in this session. */
  allowed?: "once" | "session";
}

export type TerminalReply = Omit<Extract<Command, { type: "terminal.respond" }>, "type" | "requestId">;

export interface CommandLine {
  command: string;
  /** Inside the worktree; empty is the worktree itself. */
  folder: string;
}

export interface AskedCommand extends CommandLine {
  name: string;
  /** What ran under this name when the user last said yes. */
  was?: CommandLine;
}

/** Claude asking for the project's saved commands, or for a tab with a line typed in. */
export interface CommandRequest {
  sessionId: string;
  requestId: string;
  action: "list" | "start" | "stop" | "output" | "suggest";
  name?: string;
  port?: number;
  /** The line the user was shown and said yes to. */
  allowed?: CommandLine;
  lines?: number;
  /** The user said yes to reading: this once, or for the whole session. */
  reading?: "once" | "session";
  /** The line to type in. */
  command?: string;
}

export type CommandReply = Omit<Extract<Command, { type: "command.respond" }>, "type" | "requestId">;
export interface NewSession {
  title: string;
  prompt: string;
  branch?: string;
}

/** Claude asking about the other sessions of its project, or to start some. */
export interface SessionsRequest {
  sessionId: string;
  requestId: string;
  action: "list" | "read" | "start" | "message";
  session?: string;
  messages?: number;
  search?: string;
  text?: string;
  sessions?: NewSession[];
  /** The user said yes. */
  allowed?: boolean;
}

export type SessionsReply = Omit<Extract<Command, { type: "sessions.respond" }>, "type" | "requestId">;

export interface PermissionRequest {
  sessionId: string;
  requestId: string;
  /** The subagent that asks, when it isn't Claude itself. */
  taskId?: string;
  toolName: string;
  input: Record<string, unknown>;
  title?: string;
  description?: string;
  decisionReason?: string;
  blockedPath?: string;
  defaultToNo?: boolean;
  // The file a file tool would change, as it is now: null when it doesn't exist yet,
  // left out when it couldn't be read or is too large to show.
  fileContent?: string | null;
  alwaysAllow?: PermissionUpdate[];
  /** The folder it wants to read in, when the session hasn't been given that one. */
  outsideFolder?: string;
  /** What Claude asks for on a website in the preview. */
  preview?: PreviewAsk["kind"];
}

export type FoundSession = Pick<
  SDKSessionInfo,
  "sessionId" | "summary" | "customTitle" | "cwd" | "createdAt" | "lastModified"
> & { spawned: boolean; parent?: string };

/** A pull request a session's transcript says it opened. */
export interface FoundPull {
  sessionId: string;
  repo: string;
  number: number;
}

export type ModelOption = Pick<
  ModelInfo,
  | "value"
  | "resolvedModel"
  | "displayName"
  | "description"
  | "supportsAutoMode"
  | "supportsEffort"
  | "supportedEffortLevels"
  | "supportsFastMode"
> & { defaultEffort?: EffortLevel; contextWindow?: number };

export interface ContextReading {
  model: string;
  used: number;
  max: number;
  /** Where Claude Code shortens the conversation by itself, unless that is turned off. */
  shortensAt: number | null;
  conversation: { work: number; replies: number; files: number; messages: number };
  connectors: { name: string; tokens: number }[];
  builtIn: number;
  instructions: number;
  memory: { path: string; type: string; tokens: number }[];
  servers: { name: string; status: string }[];
}

export interface PlanLimit {
  id: string;
  label: string;
  percent: number;
  // ISO 8601, or null when the window has no reset time yet.
  resetsAt: string | null;
}

// Null where plan limits don't apply: API keys, Bedrock, Vertex.
export interface PlanUsage {
  plan: string | null;
  limits: PlanLimit[];
  /** Usage beyond the plan's limits, paid for separately. */
  credits?: { on: boolean; percent: number | null };
}

/** `limit` is the session's spending limit. */
export type EndReason = "completed" | "stopped" | "failed" | "limit";

export interface EventPayloads {
  "sidecar.ready": { protocol: number; pid: number };
  /** Both folders are there only when the session starts in one and works in another. */
  "session.started": { sessionId: string; startFolder?: string; workFolder?: string };
  "session.messagesRead": MessagesRead;
  "session.message": { sessionId: string; message: SDKMessage };
  /** `before` is there when a part of a session was asked for that comes before another. */
  "session.history": HistoryPart & { sessionId: string; before?: string; subagents: SavedSubagent[] };
  "session.context": { sessionId: string; reading: ContextReading };
  /** What the session has cost so far, while it works under a limit. */
  "session.spent": { sessionId: string; usd: number };
  "session.ended": { sessionId: string; reason: EndReason; error?: string };
  "task.output": { sessionId: string; taskId: string; most: number; output: TaskOutput };
  "permission.requested": PermissionRequest;
  "permission.settled": { sessionId: string; requestId: string };
  /** A tool that can write files is done, and waits for the app to keep the versions of the artifacts. */
  "artifacts.written": { sessionId: string; requestId: string };
  "preview.requested": PreviewRequest;
  "terminal.requested": TerminalRequest;
  "command.requested": CommandRequest;
  "sessions.requested": SessionsRequest;
  "models.listed": { account: string; models: ModelOption[] };
  "commands.listed": { cwd: string; commands?: CommandOption[]; error?: string };
  "plan.usage": { account: string; usage: PlanUsage | null };
  "sessions.listed": { sessions: FoundSession[] };
  "sessions.pulls": { pulls: FoundPull[] };
  "session.text": { sessionId: string; text: string };
  /** The whole summary so far. */
  "handoff.drafted": { requestId: string; text?: string; done?: boolean; error?: string };
  "commit.drafted": { requestId: string; message?: string; error?: string };
  "skill.drafted": { requestId: string; text?: string; error?: string };
  "review.progress": { sessionId: string; reading: string | null; done: string[]; usd?: number };
  /** What a pull request does, and where to start reading it. */
  "review.summary": { sessionId: string; summary: { does: string; start: string } };
  "review.comment": { sessionId: string; comment: ReviewRemark };
  /** `misplaced` counts comments that fit no changed line. `resetsAt` is in milliseconds. */
  "review.ended": {
    sessionId: string;
    reason: EndReason;
    error?: string;
    resetsAt?: number;
    done: string[];
    misplaced: number;
    usd?: number;
  };
  "connectors.answered": { requestId: string; connectors?: ConnectorState[]; error?: string };
  "pull.drafted": { requestId: string; body?: string; error?: string };
  error: { message: string; command?: Command | string };
}

export type EventType = keyof EventPayloads;

// Sent by the Rust host on the same channel, never by the sidecar.
export interface HostEventPayloads {
  "sidecar.exited": { code: number | null; error: string | null; restarting: boolean };
  "sessions.changed": Record<string, never>;
  "accounts.changed": Record<string, never>;
}

type Envelope<Payloads> = {
  [K in keyof Payloads]: { type: K; v: number; ts: number; payload: Payloads[K] };
}[keyof Payloads];

export type SidecarEvent = Envelope<EventPayloads>;
export type HostEvent = Envelope<HostEventPayloads>;

export function parseCommand(line: string): Command {
  const value: unknown = JSON.parse(line);
  if (typeof value !== "object" || value === null || !("type" in value)) {
    throw new Error("command must be an object with a type");
  }
  const command = value as Command;
  if (command.account !== undefined && typeof command.account?.id !== "string") {
    throw new Error("account must have an id");
  }
  switch (command.type) {
    case "session.stop":
      requireString(command, "sessionId");
      return command;
    case "session.stopTask":
      requireString(command, "sessionId");
      requireString(command, "taskId");
      return command;
    case "task.output":
      requireString(command, "sessionId");
      requireString(command, "taskId");
      if (!Number.isInteger(command.most) || command.most < 1) throw new Error("most must be a whole number above 0");
      return command;
    case "session.queue":
      requireString(command, "sessionId");
      if (!Array.isArray(command.messages) || !command.messages.every(isWaitingMessage)) {
        throw new Error("messages must be a list of messages with an id, and text or attachments");
      }
      return command;
    case "session.rename":
      requireString(command, "sessionId");
      requireString(command, "title");
      return command;
    case "session.delete":
      requireString(command, "sessionId");
      return command;
    case "session.history":
      requireString(command, "sessionId");
      requireString(command, "cwd");
      if (command.limit !== undefined && (!Number.isInteger(command.limit) || command.limit < 1)) {
        throw new Error("limit must be a whole number above 0");
      }
      if (command.before !== undefined) requireString(command, "before");
      if (command.until !== undefined) requireString(command, "until");
      return command;
    case "session.start":
      requireString(command, "sessionId");
      requireString(command, "cwd");
      if (command.workFolder !== undefined) requireString(command, "workFolder");
      if (command.attachments !== undefined && !isAttachments(command.attachments)) {
        throw new Error("attachments must be a list with a kind, name and path");
      }
      if (command.attachmentsFolder !== undefined) requireString(command, "attachmentsFolder");
      if (!command.attachments?.length) requireString(command, "prompt");
      else if (typeof command.prompt !== "string") throw new Error("prompt must be a string");
      if (command.permissionMode !== undefined) requireMode(command.permissionMode);
      if (command.model !== undefined) requireString(command, "model");
      if (command.effort !== undefined) requireEffort(command.effort);
      if (command.port !== undefined) requirePort(command.port);
      if (command.resumeAt !== undefined) requireString(command, "resumeAt");
      requireNames(command, "withoutConnectors");
      if (command.fixing !== undefined && !(isObject(command.fixing) && Number(command.fixing.budget) > 0)) {
        throw new Error("fixing must have a budget above 0");
      }
      if (command.options !== undefined) requireOptions(command.options);
      if (command.trial !== undefined && !isObject(command.trial)) throw new Error("trial must be an object");
      return command;
    case "context.read":
      requireString(command, "sessionId");
      requireString(command, "cwd");
      if (command.model !== undefined) requireString(command, "model");
      if (command.resumeAt !== undefined) requireString(command, "resumeAt");
      requireNames(command, "withoutConnectors");
      if (command.reconnect !== undefined) requireString(command, "reconnect");
      return command;
    case "session.setMode":
      requireString(command, "sessionId");
      requireMode(command.mode);
      return command;
    case "session.setModel":
      requireString(command, "sessionId");
      requireString(command, "model");
      return command;
    case "session.setEffort":
      requireString(command, "sessionId");
      if (command.effort !== null) requireEffort(command.effort);
      return command;
    case "session.setOptions":
      requireString(command, "sessionId");
      requireOptions(command.options);
      return command;
    case "sessions.index":
      if (
        !Array.isArray(command.sessions) ||
        !command.sessions.every((session) => isObject(session) && isText(session.sessionId) && isText(session.cwd))
      ) {
        throw new Error("sessions must be a list of sessionId and cwd");
      }
      return command;
    case "commands.list":
      requireString(command, "cwd");
      return command;
    case "handoff.draft":
      for (const field of ["requestId", "sessionId", "cwd"] as const) requireString(command, field);
      return command;
    case "handoff.stop":
      requireString(command, "requestId");
      return command;
    case "commit.draft":
      requireString(command, "requestId");
      requireString(command, "cwd");
      requireString(command, "diff");
      if (!Array.isArray(command.recent) || !command.recent.every((subject) => typeof subject === "string")) {
        throw new Error("recent must be a list of commit subjects");
      }
      return command;
    case "review.start":
      requireString(command, "sessionId");
      requireString(command, "cwd");
      if (!Array.isArray(command.files) || !command.files.length || !command.files.every(isReviewFile)) {
        throw new Error("files must be a list with a path, status and patch");
      }
      if (
        !Array.isArray(command.known) ||
        !command.known.every((one) => isObject(one) && isText(one.file) && isText(one.title))
      ) {
        throw new Error("known must be a list with a file, line and title");
      }
      if (command.about !== undefined && !(isObject(command.about) && isText(command.about.title))) {
        throw new Error("about must have a title and body");
      }
      if (command.lookFor !== undefined) requireString(command, "lookFor");
      if (command.model !== undefined) requireString(command, "model");
      return command;
    case "review.stop":
      requireString(command, "sessionId");
      return command;
    case "connectors":
      requireString(command, "requestId");
      requireString(command, "cwd");
      requireNames(command, "withoutConnectors");
      if (!isObject(command.ask) || !isText(command.ask.kind)) throw new Error("ask must be an object with a kind");
      return command;
    case "skill.draft":
      for (const field of ["requestId", "cwd", "need"] as const) requireString(command, field);
      if (command.kind !== "skill" && command.kind !== "agent") throw new Error("kind must be skill or agent");
      return command;
    case "pull.draft":
      for (const field of ["requestId", "cwd", "title", "diff"] as const) requireString(command, field);
      if (typeof command.task !== "string" || typeof command.log !== "string") {
        throw new Error("task and log must be strings");
      }
      if (!Array.isArray(command.examples) || !command.examples.every((body) => typeof body === "string")) {
        throw new Error("examples must be a list of descriptions");
      }
      for (const field of ["template", "current"] as const) {
        if (command[field] !== undefined && typeof command[field] !== "string") {
          throw new Error(`${field} must be a string`);
        }
      }
      return command;
    case "sessions.list":
    case "models.list":
    case "plan.usage":
      return command;
    case "permission.respond":
      requireString(command, "sessionId");
      requireString(command, "requestId");
      if (command.decision !== "allow" && command.decision !== "deny") {
        throw new Error("decision must be allow or deny");
      }
      if (command.input !== undefined && (command.decision !== "allow" || !isObject(command.input))) {
        throw new Error("input must be an object, and only comes with allow");
      }
      if (command.always !== undefined && (command.always !== true || command.decision !== "allow" || command.input)) {
        throw new Error("always only comes as true with allow and no edited input");
      }
      if (command.folder !== undefined && (command.decision !== "allow" || !isText(command.folder))) {
        throw new Error("folder must be a path, and only comes with allow");
      }
      if (command.reason !== undefined && (command.decision !== "deny" || typeof command.reason !== "string")) {
        throw new Error("reason must be text, and only comes with deny");
      }
      return command;
    case "artifacts.kept":
      requireString(command, "requestId");
      return command;
    case "preview.respond":
      requireString(command, "requestId");
      for (const key of ["text", "image", "error"] as const) {
        if (command[key] !== undefined) requireString(command, key);
      }
      if (command.ask !== undefined && !isPreviewAsk(command.ask)) throw new Error("ask must name a website");
      return command;
    case "terminal.respond":
    case "sessions.respond":
      requireString(command, "requestId");
      for (const key of ["text", "ask", "error"] as const) {
        if (command[key] !== undefined) requireString(command, key);
      }
      return command;
    case "command.respond":
      requireString(command, "requestId");
      for (const key of ["text", "read", "error"] as const) {
        if (command[key] !== undefined) requireString(command, key);
      }
      if (command.ask !== undefined && !isAskedCommand(command.ask)) throw new Error("ask must be a saved command");
      return command;
    default:
      throw new Error(`unknown command type: ${String((command as { type: unknown }).type)}`);
  }
}

const isLine = (value: unknown) => {
  const { command, folder } = (value ?? {}) as Partial<CommandLine>;
  return typeof command === "string" && typeof folder === "string";
};

const isAskedCommand = (value: unknown) => {
  const { name, was } = (value ?? {}) as Partial<AskedCommand>;
  return isLine(value) && typeof name === "string" && (was === undefined || isLine(was));
};

const ATTACHMENT_KINDS: unknown[] = ["image", "file", "project", "text"] satisfies AttachmentKind[];

const isAttachments = (value: unknown) =>
  Array.isArray(value) &&
  value.every(
    (item: Attachment) =>
      isObject(item) &&
      ATTACHMENT_KINDS.includes(item.kind) &&
      isText(item.name) &&
      isText(item.path) &&
      (item.about === undefined || typeof item.about === "string"),
  );

function isPreviewAsk(value: unknown) {
  if (!isObject(value)) return false;
  const { kind, origin, what } = value as PreviewAsk;
  return ["site", "act", "script"].includes(kind) && isText(origin) && (what === undefined || isText(what));
}

const isReviewFile = (value: unknown) =>
  isObject(value) &&
  isText((value as ReviewFile).path) &&
  ["A", "M", "D", "R"].includes((value as ReviewFile).status) &&
  typeof (value as ReviewFile).patch === "string";

function isWaitingMessage(value: unknown) {
  if (!isObject(value)) return false;
  const { id, text, attachments } = value as WaitingMessage;
  if (!isText(id) || (attachments !== undefined && !isAttachments(attachments))) return false;
  return isText(text) || (text === "" && !!attachments?.length);
}

function requireMode(mode: unknown) {
  if (!SESSION_MODES.includes(mode as SessionMode)) throw new Error(`mode must be one of ${SESSION_MODES.join(", ")}`);
}

function requirePort(port: unknown) {
  if (!Number.isInteger(port) || (port as number) < 1 || (port as number) > 65535) {
    throw new Error("port must be a whole number from 1 to 65535");
  }
}

function requireEffort(effort: unknown) {
  if (!EFFORT_LEVELS.includes(effort as EffortLevel)) {
    throw new Error(`effort must be one of ${EFFORT_LEVELS.join(", ")}`);
  }
}

function requireOptions(options: unknown) {
  if (!isObject(options)) throw new Error("options must be an object");
  const { folders, fallbackModel, fastMode, limit, outputStyle } = options as SessionOptions;
  if (!Array.isArray(folders) || !folders.every(isText)) throw new Error("folders must be a list of paths");
  if (fallbackModel !== null && !isText(fallbackModel)) throw new Error("fallbackModel must be a model or null");
  if (typeof fastMode !== "boolean") throw new Error("fastMode must be true or false");
  if (outputStyle !== null && !isText(outputStyle)) throw new Error("outputStyle must be a style or null");
  if (limit !== null && !(typeof limit === "number" && limit > 0)) throw new Error("limit must be above 0 or null");
}

const isObject = (value: unknown) => typeof value === "object" && value !== null && !Array.isArray(value);

const isText = (value: unknown) => typeof value === "string" && value.length > 0;

function requireString(command: object, key: string) {
  const value = (command as Record<string, unknown>)[key];
  if (typeof value !== "string" || value.length === 0) throw new Error(`${key} must be a non-empty string`);
}

function requireNames(command: object, key: string) {
  const value = (command as Record<string, unknown>)[key];
  if (value !== undefined && !(Array.isArray(value) && value.every(isText))) {
    throw new Error(`${key} must be a list of names`);
  }
}
