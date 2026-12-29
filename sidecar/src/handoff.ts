import { query } from "@anthropic-ai/claude-agent-sdk";
import { accountEnv } from "./account.ts";
import { quietOptions } from "./claude.ts";
import { withVariables } from "./options.ts";
import type { Command } from "./protocol.ts";

const DRAFT_TIMEOUT_MS = 180_000;

export const HANDOFF_PROMPT = [
  "Another session takes over from here. It sees the same files, but nothing of this conversation. Write what it needs to know, for the user to check first.",
  "Use exactly these four headings, each alone on its line, with short plain sentences under it: Goal, Done, Decided, Next.",
  "Goal: what the user wants in the end. Done: what works now, and any command still running in the background. Decided: choices to keep, with the reason if it isn't obvious, and what was tried and didn't work. Next: what to do first, then the rest in order.",
  "Only write what comes from this conversation, and leave out what your instructions say about you or your tools. Name files and commands exactly. Keep it under 250 words. Don't use any tools. Reply with the summary only.",
].join("\n\n");

type HandoffCommand = Extract<Command, { type: "handoff.draft" }>;

/** Asks a copy of the session, so nothing of it lands in the session itself. */
export async function draftHandoff(
  command: HandoffCommand,
  abortController: AbortController,
  onText: (text: string) => void,
): Promise<{ text: string; cost: number }> {
  const timer = setTimeout(() => abortController.abort(), DRAFT_TIMEOUT_MS);
  try {
    const draft = query({
      prompt: HANDOFF_PROMPT,
      options: {
        ...quietOptions(command.cwd),
        abortController,
        resume: command.sessionId,
        forkSession: true,
        ...(command.resumeAt && { resumeSessionAt: command.resumeAt }),
        ...(command.model && { model: command.model }),
        env: accountEnv(withVariables(process.env, command.keys)),
        tools: [],
        strictMcpConfig: true,
        maxTurns: 1,
        persistSession: false,
        includePartialMessages: true,
      },
    });
    // Aborting alone lets the reply run to its end.
    abortController.signal.addEventListener("abort", () => draft.close(), { once: true });
    let text = "";
    for await (const message of draft) {
      if (message.type === "stream_event" && !message.parent_tool_use_id) {
        const { event } = message;
        if (event.type !== "content_block_delta" || event.delta.type !== "text_delta") continue;
        text += event.delta.text;
        onText(text);
      }
      if (message.type !== "result") continue;
      const cost = message.total_cost_usd;
      const written = message.subtype === "success" && !message.is_error ? message.result.trim() : "";
      return { text: written, cost };
    }
    return { text: "", cost: 0 };
  } finally {
    clearTimeout(timer);
  }
}
