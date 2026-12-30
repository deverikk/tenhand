import { AsyncResource } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import {
  createSdkMcpServer,
  deleteSession,
  listSessions,
  query,
  renameSession,
  type CanUseTool,
  type Options,
  type PermissionResult,
  type Query,
} from "@anthropic-ai/claude-agent-sdk";
import { accountEnv, accountId, asAccount } from "./account.ts";
import { readRule } from "./attachments.ts";
import { ARTIFACT_TOOL, artifactRequests, artifactTool, keepVersions } from "./artifacts.ts";
import { PREVIEW_TOOLS, previewRequests, previewTools } from "./preview.ts";
import { baseOptions } from "./claude.ts";
import { fixingEnv, fixingOptions } from "./fixing.ts";
import { hasTrouble, leftOut, readContext, readIdleContext, reconnected } from "./context.ts";
import { answerConnectors } from "./connectors.ts";
import { listCommands } from "./commands.ts";
import { draftCommitMessage } from "./commit.ts";
import { draftHandoff } from "./handoff.ts";
import { denialMessage } from "./denial.ts";
import { draftPullDescription } from "./pull.ts";
import { currentContent } from "./files.ts";
import { isLatest, listModels } from "./models.ts";
import {
  budgetFirst,
  flagSettings,
  outsideFolder,
  readCost,
  Spending,
  startOptions,
  suggestOptions,
  workOptions,
  withSettings,
  withVariables,
} from "./options.ts";
import { readPlanUsage } from "./plan.ts";
import { Reviews } from "./review.ts";
import { alwaysAllowRules } from "./rules.ts";
import { Run, SUGGESTION_LIMIT_MS } from "./run.ts";
import { draftSkill } from "./skill.ts";
import { sessionHistory } from "./history.ts";
import { HookReports } from "./hooks.ts";
import { inspectSessions, openedPulls } from "./inspect.ts";
import { HistoryParts } from "./parts.ts";
import { savedSubagents } from "./subagents.ts";
import { TaskOutputs } from "./taskOutput.ts";
import { linkedToolNames, linkedTools, sessionsRequests } from "./linkedSessions.ts";
import { REPORT_TOOL, reportTool } from "./loops.ts";
import { COMMAND_TOOLS, commandRequests, commandTools, ModeNow } from "./savedCommands.ts";
import { TERMINAL_TOOLS, terminalRequests, terminalTools, type AskUser } from "./terminals.ts";
import { transcriptText } from "./transcript.ts";
import { keepClaudeCurrent } from "./updates.ts";
import {
  parseCommand,
  PROTOCOL_VERSION,
  type Command,
  type EventPayloads,
  type EventType,
  type PermissionReply,
} from "./protocol.ts";

interface Session {
  account: string;
  abortController: AbortController;
  run: Run;
  query?: Query;
  workFolder?: string;
  folders: string[];
  spending: Spending;
  mode: ModeNow;
  permissions: Map<string, (reply: PermissionReply | null) => void>;
}

const sessions = new Map<string, Session>();

const handoffs = new Map<string, AbortController>();

const taskOutputs = new TaskOutputs();

const histories = new HistoryParts(sessionHistory);

const STOPPED = "The session stopped before the user answered.";

function emit<T extends EventType>(type: T, payload: EventPayloads[T]) {
  process.stdout.write(`${JSON.stringify({ type, v: PROTOCOL_VERSION, ts: Date.now(), payload })}\n`);
}

const reviews = new Reviews(emit);

function askPermission(sessionId: string, session: Session): CanUseTool {
  const { permissions } = session;
  return async (toolName, input, options) => {
    const [fileContent, folder] = await Promise.all([
      currentContent(toolName, input),
      outsideFolder(toolName, input, session.folders),
    ]);
    const alwaysAllow = alwaysAllowRules(options.suggestions, options.suppressAlwaysAllowRule);
    return new Promise<PermissionResult>((resolve) => {
      const requestId = options.toolUseID;
      const onAbort = () => answer(null);
      const answer = (reply: PermissionReply | null) => {
        if (!permissions.delete(requestId)) return;
        options.signal.removeEventListener("abort", onAbort);
        emit("permission.settled", { sessionId, requestId });
        if (!reply) return resolve({ behavior: "deny", message: STOPPED });
        if (reply.decision === "deny") {
          const message = denialMessage(toolName, reply.reason);
          return resolve({ behavior: "deny", message, decisionClassification: "user_reject" });
        }
        const always = reply.always && alwaysAllow.length > 0;
        if (reply.folder) session.folders.push(reply.folder);
        resolve({
          behavior: "allow",
          updatedInput: reply.input ?? input,
          ...(always && { updatedPermissions: alwaysAllow }),
          ...(reply.folder && {
            updatedPermissions: [{ type: "addDirectories", directories: [reply.folder], destination: "session" }],
          }),
          decisionClassification: always ? "user_permanent" : "user_temporary",
        });
      };

      if (options.signal.aborted) return resolve({ behavior: "deny", message: STOPPED, interrupt: true });
      permissions.set(requestId, answer);
      options.signal.addEventListener("abort", onAbort, { once: true });
      emit("permission.requested", {
        sessionId,
        requestId,
        ...(options.agentID && { taskId: options.agentID }),
        toolName,
        input,
        title: options.title,
        description: options.description,
        decisionReason: options.decisionReason,
        blockedPath: options.blockedPath,
        defaultToNo: options.defaultToNo,
        fileContent,
        ...(alwaysAllow.length > 0 && { alwaysAllow }),
        ...(folder && { outsideFolder: folder }),
      });
    });
  };
}

/** For the tools that ask by themselves, as Claude Code never asks about them. */
const askItself =
  (sessionId: string, { permissions }: Session): AskUser =>
  (ask, signal) =>
    new Promise((resolve) => {
      if (signal?.aborted) return resolve(null);
      const requestId = randomUUID();
      const onAbort = () => answer(null);
      const answer = (reply: PermissionReply | null) => {
        if (!permissions.delete(requestId)) return;
        signal?.removeEventListener("abort", onAbort);
        emit("permission.settled", { sessionId, requestId });
        resolve(reply);
      };
      permissions.set(requestId, answer);
      signal?.addEventListener("abort", onAbort, { once: true });
      emit("permission.requested", { sessionId, requestId, ...ask });
    });

type StartCommand = Extract<Command, { type: "session.start" }>;

const trialOptions = ({ withoutUserSettings }: NonNullable<StartCommand["trial"]>): Partial<Options> => ({
  persistSession: false,
  ...(withoutUserSettings && { settingSources: ["project", "local"] }),
});

const keptOptions = (
  { sessionId, cwd, workFolder = cwd, resume, attachmentsFolder, fixing, loop, startsSessions = false }: StartCommand,
  askUser: AskUser,
  mode: ModeNow,
): Partial<Options> => ({
  hooks: {
    ...keepVersions(workFolder, sessionId, (requestId) => emit("artifacts.written", { sessionId, requestId })),
    PreToolUse: [...mode.hooks, ...((fixing && fixingOptions(fixing.budget).hooks?.PreToolUse) ?? [])],
  },
  ...(resume ? { resume: sessionId } : { sessionId }),
  mcpServers: {
    tenhand: createSdkMcpServer({
      name: "tenhand",
      tools: [
        artifactTool(workFolder, cwd),
        ...previewTools(sessionId, (request) => emit("preview.requested", request), askUser, mode.now),
        ...terminalTools(sessionId, (request) => emit("terminal.requested", request), askUser),
        ...commandTools(sessionId, (request) => emit("command.requested", request), askUser, mode.planning),
        ...linkedTools(sessionId, startsSessions, (request) => emit("sessions.requested", request), askUser),
        ...(loop ? [reportTool()] : []),
      ],
    }),
  },
  // These only touch the session's own .artifacts folder and its own preview, which the
  // user watches and can take back. What needs asking, on a website or for a terminal, the
  // tools ask themselves. Attachments are the user's own.
  allowedTools: [
    ARTIFACT_TOOL,
    ...PREVIEW_TOOLS,
    ...TERMINAL_TOOLS,
    ...COMMAND_TOOLS,
    ...linkedToolNames(startsSessions),
    ...(loop ? [REPORT_TOOL] : []),
    ...(attachmentsFolder ? [readRule(attachmentsFolder)] : []),
  ],
});

async function runSession(command: StartCommand) {
  const { sessionId, workFolder } = command;
  if (sessions.has(sessionId)) throw new Error(`session already running: ${sessionId}`);

  const abortController = new AbortController();
  const budget = command.fixing?.budget;
  const ownBudget = budgetFirst(budget, command.options, command.spent);
  let limitReached = false;
  const session: Session = {
    account: accountId(),
    abortController,
    workFolder,
    folders: [command.cwd, ...(workFolder ? [workFolder] : []), ...(command.options?.folders ?? [])],
    spending: new Spending(
      command.options?.limit ?? null,
      async () => session.query && readCost(session.query),
      (usd) => emit("session.spent", { sessionId, usd }),
      () => {
        limitReached = true;
        session.run.stopAtLimit(() => denyAll(session));
      },
    ),
    run: new Run(abortController, (read) => emit("session.messagesRead", { sessionId, ...read })),
    mode: new ModeNow(command.permissionMode),
    permissions: new Map(),
  };
  sessions.set(sessionId, session);
  emit("session.started", { sessionId, ...(workFolder && { startFolder: command.cwd, workFolder }) });

  try {
    const kept = command.trial
      ? trialOptions(command.trial)
      : keptOptions(command, askItself(sessionId, session), session.mode);
    const base = baseOptions(command.cwd);
    const options = {
      ...base,
      ...workOptions(workFolder, base),
      abortController,
      includePartialMessages: true,
      includeHookEvents: true,
      forwardSubagentText: true,
      canUseTool: askPermission(sessionId, session),
      ...kept,
      ...(command.permissionMode && { permissionMode: command.permissionMode }),
      ...(command.model && { model: command.model }),
      ...(command.effort && { effort: command.effort }),
      env: {
        ...accountEnv(withVariables(process.env, command.keys)),
        CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1",
        ...(command.port && { PORT: String(command.port) }),
        ...(command.fixing && fixingEnv(process.env)),
      },
      ...(command.fixing && { ...fixingOptions(command.fixing.budget), hooks: kept.hooks }),
      ...(command.resume && command.resumeAt && { resumeSessionAt: command.resumeAt }),
      ...withSettings(
        withSettings(startOptions(command.options, command.spent, workFolder), suggestOptions(command.suggest)),
        leftOut(command.withoutConnectors, command.withoutHooks),
      ),
      ...(ownBudget && { maxBudgetUsd: budget }),
    };
    session.run.inbox.send(command.prompt, command.attachments);
    session.query = query({ prompt: session.run.inbox, options });
    const live = session.query;
    let suggested = () => {};
    const hooks = new HookReports();
    // A first reply can take long, so what Claude has to do without is told before it ends.
    void hasTrouble(live)
      .then(async (trouble) => trouble && emit("session.context", { sessionId, reading: await readContext(live) }))
      .catch(() => {});
    const ending = await session.run.follow(live, (message) => {
      taskOutputs.note(message);
      if (message.type === "system" && "permissionMode" in message) session.mode.note(message.permissionMode);
      const passed = hooks.pass(message);
      if (passed) emit("session.message", { sessionId, message: passed });
      if (message.type === "assistant") session.spending.note();
      if (message.type === "prompt_suggestion") suggested();
      if (message.type !== "result") return;
      // Claude Code never suggests anything after the first reply.
      if (command.suggest && command.resume && !message.is_error) {
        session.run.hold(new Promise<void>((resolve) => (suggested = resolve)), SUGGESTION_LIMIT_MS);
      }
      session.run.hold(readContext(live).then((reading) => emit("session.context", { sessionId, reading })));
    });
    // Only the session's own limit is a pause that goes on once it is raised.
    if (ending.reason === "limit" && ownBudget && !limitReached) {
      emit("session.ended", { sessionId, reason: "failed", error: "This fix has used up its budget." });
    } else emit("session.ended", { sessionId, ...ending });
  } catch (error) {
    emit("session.ended", { sessionId, reason: "failed", error: errorMessage(error) });
  } finally {
    session.spending.close();
    denyAll(session);
    previewRequests.cancel(sessionId);
    artifactRequests.cancel(sessionId);
    terminalRequests.cancel(sessionId);
    commandRequests.cancel(sessionId);
    sessionsRequests.cancel(sessionId);
    sessions.delete(sessionId);
  }
}

async function contextOf(command: Extract<Command, { type: "context.read" }>) {
  const live = sessions.get(command.sessionId)?.query;
  if (live) {
    if (command.reconnect) await reconnected(live, command.reconnect);
    return readContext(live);
  }
  return readIdleContext(command.cwd, {
    ...(command.model && { model: command.model }),
    ...(command.resume && { resume: command.sessionId }),
    ...(command.resume && command.resumeAt && { resumeSessionAt: command.resumeAt }),
    ...leftOut(command.withoutConnectors),
    ...(command.keys && { env: accountEnv(withVariables(process.env, command.keys)) }),
  });
}

async function writeHandoff(command: Extract<Command, { type: "handoff.draft" }>) {
  const { requestId, sessionId, spent } = command;
  const abortController = new AbortController();
  handoffs.set(requestId, abortController);
  try {
    const { text, cost } = await draftHandoff(command, abortController, (text) =>
      emit("handoff.drafted", { requestId, text }),
    );
    if (cost) emit("session.spent", { sessionId, usd: spent + cost });
    if (text) emit("handoff.drafted", { requestId, text, done: true });
    else emit("handoff.drafted", { requestId, error: "it didn't reply" });
  } catch (error) {
    emit("handoff.drafted", { requestId, error: errorMessage(error) });
  } finally {
    handoffs.delete(requestId);
  }
}

// Lists the models again for every account that asked, signed in as that account.
const relisting = new Map<string, () => void>();

async function sendModels(command: Command) {
  try {
    const account = accountId();
    const listing = listModels();
    for (const list of [listing.models, listing.complete]) {
      const models = await list;
      if (!isLatest(listing)) return;
      emit("models.listed", { account, models });
    }
  } catch (error) {
    emit("error", { message: errorMessage(error), command });
  }
}

const withoutKeys = <T extends Command>(command: T): T => ({ ...command, keys: undefined });

function handle(command: Command) {
  switch (command.type) {
    case "session.start":
      return void runSession(command).catch((error) =>
        emit("error", { message: errorMessage(error), command: withoutKeys(command) }),
      );
    case "context.read":
      return void contextOf(command).then(
        (reading) => emit("session.context", { sessionId: command.sessionId, reading }),
        (error) => emit("error", { message: errorMessage(error), command: withoutKeys(command) }),
      );
    case "session.stop": {
      const session = sessions.get(command.sessionId);
      if (!session) return emit("error", { message: `no such session: ${command.sessionId}`, command });
      return session.run.stop(() => denyAll(session));
    }
    case "session.stopTask": {
      const session = sessions.get(command.sessionId);
      return void session?.query
        ?.stopTask(command.taskId)
        .catch((error) => emit("error", { message: errorMessage(error), command }));
    }
    case "task.output": {
      const { sessionId, taskId, most, known } = command;
      return void taskOutputs.read(taskId, most, known).then(
        (output) => output && emit("task.output", { sessionId, taskId, most, output }),
        (error) => emit("error", { message: errorMessage(error), command }),
      );
    }
    case "session.queue":
      return sessions.get(command.sessionId)?.run.queue(command.messages);
    case "session.setMode": {
      const session = sessions.get(command.sessionId);
      if (!session) return;
      // A looser mode counts once Claude Code took it, a stricter one at once.
      if (command.mode !== "auto") session.mode.note(command.mode);
      return void session.query
        ?.setPermissionMode(command.mode)
        .then(() => session.mode.note(command.mode))
        .catch((error) => emit("error", { message: errorMessage(error), command }));
    }
    case "session.setModel": {
      const session = sessions.get(command.sessionId);
      return void session?.query
        ?.setModel(command.model)
        .catch((error) => emit("error", { message: errorMessage(error), command }));
    }
    case "session.setEffort": {
      const session = sessions.get(command.sessionId);
      return void session?.query
        ?.applyFlagSettings({ effortLevel: command.effort })
        .catch((error) => emit("error", { message: errorMessage(error), command }));
    }
    case "session.setOptions": {
      const session = sessions.get(command.sessionId);
      if (!session) return;
      const { options } = command;
      // A folder taken back stays open to Claude Code until this run ends.
      session.folders.push(...options.folders);
      if (options.limit !== session.spending.limit) session.spending.change(options.limit);
      const live = session.query;
      // It may have been written a moment ago, and Claude Code only knows the styles it started with.
      const known = options.outputStyle && live?.reloadOutputStyles().catch(() => {});
      return void Promise.resolve(known)
        .then(() => live?.applyFlagSettings(flagSettings(options, session.workFolder)))
        .catch((error) => emit("error", { message: errorMessage(error), command }));
    }
    case "session.history": {
      const { sessionId, before } = command;
      return void histories
        .answer(command)
        .then(async (part) => {
          const subagents = await savedSubagents(sessionId, part.messages).catch(() => []);
          emit("session.history", { sessionId, ...(before !== undefined && { before }), ...part, subagents });
        })
        .catch((error: unknown) => emit("error", { message: errorMessage(error), command }));
    }
    case "session.rename":
      return void changeTranscript(command, () => renameSession(command.sessionId, command.title));
    case "session.delete":
      if (sessions.has(command.sessionId)) {
        return emit("error", { message: `session is running: ${command.sessionId}`, command });
      }
      histories.forget(command.sessionId);
      return void changeTranscript(command, () => deleteSession(command.sessionId));
    case "sessions.index":
      indexing = indexing.then(() => indexSessions(command));
      return;
    case "sessions.list":
      // Leaves out headless runs, like Claude Code's own /resume list does.
      return void listSessions({ includeProgrammatic: false })
        .then(async (found) => {
          const inspected = await inspectSessions(found);
          emit("sessions.listed", {
            sessions: found.map(({ sessionId, summary, customTitle, cwd, createdAt, lastModified }) => ({
              sessionId,
              summary,
              customTitle,
              cwd: inspected.get(sessionId)?.cwd ?? cwd,
              createdAt,
              lastModified,
              spawned: inspected.get(sessionId)?.spawned ?? false,
              parent: inspected.get(sessionId)?.parent,
            })),
          });
        })
        .catch((error: unknown) => emit("error", { message: errorMessage(error), command }));
    case "models.list": {
      relisting.set(
        accountId(),
        AsyncResource.bind(() => void sendModels(command)),
      );
      return void sendModels(command);
    }
    case "commands.list": {
      const { cwd } = command;
      return void listCommands(cwd).then(
        (commands) => emit("commands.listed", { cwd, commands }),
        (error: unknown) => emit("commands.listed", { cwd, error: errorMessage(error) }),
      );
    }
    case "plan.usage": {
      const account = accountId();
      const live = [...sessions.values()].find((session) => session.account === account && session.query)?.query;
      return void readPlanUsage(live)
        .then((usage) => emit("plan.usage", { account, usage }))
        .catch((error: unknown) => emit("error", { message: errorMessage(error), command }));
    }
    case "handoff.draft":
      return void writeHandoff(command);
    case "handoff.stop":
      return handoffs.get(command.requestId)?.abort();
    case "commit.draft": {
      const { requestId } = command;
      return void draftCommitMessage(command.cwd, command.diff, command.recent).then(
        (message) => emit("commit.drafted", { requestId, message }),
        (error: unknown) => emit("commit.drafted", { requestId, error: errorMessage(error) }),
      );
    }
    case "review.start":
      return void reviews
        .start(command)
        .catch((error: unknown) => emit("error", { message: errorMessage(error), command: command.type }));
    case "review.stop":
      return reviews.stop(command.sessionId);
    case "connectors": {
      const { requestId } = command;
      return void answerConnectors(command).then(
        (connectors) => emit("connectors.answered", { requestId, connectors }),
        (error: unknown) => emit("connectors.answered", { requestId, error: errorMessage(error) }),
      );
    }
    case "skill.draft": {
      const { requestId, cwd, kind, need } = command;
      return void draftSkill(cwd, kind, need).then(
        (text) => emit("skill.drafted", { requestId, text }),
        (error: unknown) => emit("skill.drafted", { requestId, error: errorMessage(error) }),
      );
    }
    case "pull.draft": {
      const { requestId, cwd, title, task, log, diff, examples, template, current } = command;
      return void draftPullDescription(cwd, { title, task, log, diff, examples, template, current }).then(
        (body) => emit("pull.drafted", { requestId, body }),
        (error: unknown) => emit("pull.drafted", { requestId, error: errorMessage(error) }),
      );
    }
    case "permission.respond": {
      const answer = sessions.get(command.sessionId)?.permissions.get(command.requestId);
      if (!answer) return emit("error", { message: `no such permission request: ${command.requestId}`, command });
      return answer({
        decision: command.decision,
        input: command.input,
        always: command.always,
        folder: command.folder,
        reason: command.reason,
      });
    }
    case "artifacts.kept":
      artifactRequests.answer(command.requestId, {});
      return;
    case "preview.respond": {
      const { requestId, text, image, ask, error } = command;
      if (!previewRequests.answer(requestId, { text, image, ask, error })) {
        emit("error", { message: `no such preview request: ${requestId}`, command });
      }
      return;
    }
    case "terminal.respond": {
      const { requestId, text, ask, error } = command;
      // One that took too long has nobody waiting for it anymore.
      terminalRequests.answer(requestId, { text, ask, error });
      return;
    }
    case "command.respond": {
      const { requestId, text, ask, read, error } = command;
      commandRequests.answer(requestId, { text, ask, read, error });
      return;
    }
    case "sessions.respond": {
      const { requestId, text, ask, error } = command;
      sessionsRequests.answer(requestId, { text, ask, error });
      return;
    }
  }
}

// A session that failed before Claude Code wrote anything has no transcript to change.
const MISSING = /not found in any project directory/;

function changeTranscript(command: Command, change: () => Promise<void>) {
  return change().catch((error) => {
    if (!MISSING.test(errorMessage(error))) emit("error", { message: errorMessage(error), command });
  });
}

// One transcript at a time, so a long backlog doesn't hold every file in memory at once.
let indexing = Promise.resolve();

async function indexSessions(command: Extract<Command, { type: "sessions.index" }>) {
  // Before any text: a session counts as read once its text is in, and its links must not be missed.
  const pulls = await openedPulls(command.sessions.map(({ sessionId }) => sessionId));
  if (pulls.length) emit("sessions.pulls", { pulls });
  for (const { sessionId, cwd } of command.sessions) {
    try {
      const messages = await sessionHistory(sessionId, cwd);
      emit("session.text", { sessionId, text: transcriptText(messages) });
    } catch (error) {
      emit("error", { message: errorMessage(error), command });
    }
  }
}

function denyAll(session: Session) {
  for (const answer of [...session.permissions.values()]) answer(null);
}

function shutdown() {
  reviews.stopAll();
  for (const { abortController } of sessions.values()) abortController.abort();
  process.exit(0);
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

const input = createInterface({ input: process.stdin });
input.on("line", (line) => {
  if (!line.trim()) return;
  try {
    const command = parseCommand(line);
    asAccount(command.account, () => handle(command));
  } catch (error) {
    emit("error", { message: errorMessage(error), command: line });
  }
});
input.on("close", shutdown);

emit("sidecar.ready", { protocol: PROTOCOL_VERSION, pid: process.pid });
keepClaudeCurrent(() => {
  for (const relist of relisting.values()) relist();
});
