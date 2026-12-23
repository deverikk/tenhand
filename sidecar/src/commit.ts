import { query } from "@anthropic-ai/claude-agent-sdk";
import { quietOptions } from "./claude.ts";

const DRAFT_TIMEOUT_MS = 90_000;

export function draftPrompt(diff: string, recent: string[]): string {
  const style = recent.length
    ? `Recent commit subjects in this repository, newest first. Match their style exactly (prefixes, scopes, case, length):\n${recent.map((subject) => `- ${subject}`).join("\n")}`
    : "This repository has no commits yet. Use a short imperative subject line.";
  return [
    "Write the git commit message for the staged changes below.",
    style,
    "Reply with the message only: one subject line, then, if the change needs it, a blank line and a short plain body. No quotes, no code fences, no sign-off or co-author lines.",
    "Changes:",
    diff,
  ].join("\n\n");
}

/** Models sometimes wrap the message in a fence or quotes, or lead with a label; keep only the message. */
export function cleanMessage(text: string): string {
  let message = text.trim();
  const fenced = /^```[^\n]*\n([\s\S]*?)\n```$/.exec(message);
  if (fenced) message = fenced[1].trim();
  message = message.replace(/^(?:commit message|message)\s*:\s*/i, "");
  if (/^(["'`]).*\1$/s.test(message)) message = message.slice(1, -1).trim();
  return message
    .split("\n")
    .filter((line) => !/^(co-authored-by|signed-off-by):/i.test(line.trim()))
    .join("\n")
    .trim();
}

export async function draftCommitMessage(cwd: string, diff: string, recent: string[]): Promise<string> {
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), DRAFT_TIMEOUT_MS);
  try {
    const draft = query({
      prompt: draftPrompt(diff, recent),
      options: {
        ...quietOptions(cwd),
        abortController,
        model: "haiku",
        tools: [],
        strictMcpConfig: true,
        maxTurns: 1,
        persistSession: false,
      },
    });
    for await (const message of draft) {
      if (message.type !== "result") continue;
      if (message.subtype !== "success") throw new Error("Claude couldn't draft a message.");
      const cleaned = cleanMessage(message.result);
      if (!cleaned) throw new Error("Claude's draft was empty.");
      return cleaned;
    }
    throw new Error("Claude didn't reply.");
  } finally {
    clearTimeout(timer);
  }
}
