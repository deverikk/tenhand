import { createInterface } from "node:readline";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { baseOptions } from "./claude.ts";
import {
  parseCommand,
  PROTOCOL_VERSION,
  type Command,
  type EventPayloads,
  type EventType,
  type SidecarEvent,
} from "./protocol.ts";

const sessions = new Map<string, AbortController>();

function emit<T extends EventType>(type: T, payload: EventPayloads[T]) {
  const event: SidecarEvent<T> = { type, v: PROTOCOL_VERSION, ts: Date.now(), payload };
  process.stdout.write(`${JSON.stringify(event)}\n`);
}

async function runSession(command: Extract<Command, { type: "session.start" }>) {
  const { sessionId } = command;
  if (sessions.has(sessionId)) throw new Error(`session already running: ${sessionId}`);

  const abortController = new AbortController();
  sessions.set(sessionId, abortController);
  emit("session.started", { sessionId });

  try {
    const options = {
      ...baseOptions(command.cwd),
      abortController,
      includePartialMessages: true,
      ...(command.resume ? { resume: sessionId } : { sessionId }),
      ...(command.model && { model: command.model }),
      ...(command.maxTurns && { maxTurns: command.maxTurns }),
      ...(command.tools && { tools: command.tools }),
    };
    for await (const message of query({ prompt: command.prompt, options })) {
      emit("session.message", { sessionId, message });
    }
    emit("session.ended", { sessionId, reason: "completed" });
  } catch (error) {
    if (abortController.signal.aborted) emit("session.ended", { sessionId, reason: "stopped" });
    else emit("session.ended", { sessionId, reason: "failed", error: errorMessage(error) });
  } finally {
    sessions.delete(sessionId);
  }
}

function handle(command: Command) {
  switch (command.type) {
    case "ping":
      return emit("pong", { id: command.id });
    case "session.start":
      return void runSession(command).catch((error) => emit("error", { message: errorMessage(error), command }));
    case "session.stop": {
      const controller = sessions.get(command.sessionId);
      if (!controller) return emit("error", { message: `no such session: ${command.sessionId}`, command });
      return controller.abort();
    }
    case "shutdown":
      return shutdown();
  }
}

function shutdown() {
  for (const controller of sessions.values()) controller.abort();
  process.exit(0);
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

const input = createInterface({ input: process.stdin });
input.on("line", (line) => {
  if (!line.trim()) return;
  try {
    handle(parseCommand(line));
  } catch (error) {
    emit("error", { message: errorMessage(error), command: line });
  }
});
input.on("close", shutdown);

emit("sidecar.ready", { protocol: PROTOCOL_VERSION, pid: process.pid });
