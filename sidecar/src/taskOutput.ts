import { open } from "node:fs/promises";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { TaskOutput } from "./protocol.ts";

const LAUNCHED = /running in background with ID: (\S+?)\. Output is being written to: (.+?\.output)\b/;

/** The files Claude Code writes the output of background tasks to. They are still there once a session has ended. */
export class TaskOutputs {
  readonly #paths = new Map<string, string>();

  note(message: SDKMessage) {
    if (message.type === "system" && message.subtype === "task_notification") {
      if (message.output_file) this.#paths.set(message.task_id, message.output_file);
    } else if (message.type === "user" && Array.isArray(message.message.content)) {
      for (const block of message.message.content) {
        if (block.type !== "tool_result") continue;
        const [, id, path] = LAUNCHED.exec(resultText(block.content)) ?? [];
        if (id) this.#paths.set(id, path);
      }
    }
  }

  /** The end of a task's output, or null when it is still as long as `known`, or nothing is known of it. */
  async read(taskId: string, most: number, known?: number): Promise<TaskOutput | null> {
    const path = this.#paths.get(taskId);
    if (!path) return null;
    const file = await open(path, "r");
    try {
      const { size } = await file.stat();
      if (size === known) return null;
      const from = Math.max(0, size - most);
      const buffer = Buffer.alloc(size - from);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, from);
      const text = buffer.toString("utf8", 0, bytesRead);
      return { text: from ? text.slice(text.indexOf("\n") + 1) : text, size, cut: from > 0 };
    } finally {
      await file.close();
    }
  }
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block: { text?: unknown } | null) => (typeof block?.text === "string" ? block.text : ""))
    .join("\n");
}
