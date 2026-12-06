import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

export type { SDKMessage };

export const PROTOCOL_VERSION = 0;

export type Command =
  | { type: "ping"; id?: string }
  | {
      type: "session.start";
      sessionId: string;
      cwd: string;
      prompt: string;
      resume?: boolean;
      model?: string;
      maxTurns?: number;
      tools?: string[];
    }
  | { type: "session.stop"; sessionId: string }
  | { type: "shutdown" };

export interface EventPayloads {
  "sidecar.ready": { protocol: number; pid: number };
  pong: { id?: string };
  "session.started": { sessionId: string };
  "session.message": { sessionId: string; message: SDKMessage };
  "session.ended": { sessionId: string; reason: "completed" | "stopped" | "failed"; error?: string };
  error: { message: string; command?: Command | string };
}

export type EventType = keyof EventPayloads;

// Sent by the Rust host on the same channel, never by the sidecar.
export interface HostEventPayloads {
  "sidecar.exited": { code: number | null; error: string | null; restarting: boolean };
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
  switch (command.type) {
    case "ping":
    case "shutdown":
      return command;
    case "session.stop":
      requireString(command, "sessionId");
      return command;
    case "session.start":
      requireString(command, "sessionId");
      requireString(command, "cwd");
      requireString(command, "prompt");
      return command;
    default:
      throw new Error(`unknown command type: ${String((command as { type: unknown }).type)}`);
  }
}

function requireString(command: object, key: string) {
  const value = (command as Record<string, unknown>)[key];
  if (typeof value !== "string" || value.length === 0) throw new Error(`${key} must be a non-empty string`);
}
