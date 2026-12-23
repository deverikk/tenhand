import { query } from "@anthropic-ai/claude-agent-sdk";
import { quietOptions } from "./claude.ts";

const DRAFT_TIMEOUT_MS = 120_000;

export interface PullDraftInput {
  title: string;
  task: string;
  log: string;
  diff: string;
  examples: string[];
}

export function pullPrompt({ title, task, log, diff, examples }: PullDraftInput): string {
  const style = examples.length
    ? `Descriptions of pull requests recently merged in this repository. Match their structure, headings, tone and length:\n\n${examples.map((body, index) => `--- Example ${index + 1} ---\n${body}`).join("\n\n")}`
    : "This repository has no merged pull requests to follow. Write a short description: what changed, why, and how to check it.";
  return [
    `Write the description for a pull request titled "${title}".`,
    task ? `The task the agent was given:\n${task}` : "",
    style,
    "Only state what the commits and the diff show. Reply with the description only, in Markdown: no title line, no code fence around it, no sign-off or co-author lines.",
    `Commits:\n${log || "(none)"}`,
    `Changes:\n${diff}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Models sometimes wrap the reply in a fence or lead with a label; keep only the description. */
export function cleanDescription(text: string): string {
  let body = text.trim();
  const fenced = /^```(?:markdown|md)?\n([\s\S]*?)\n```$/.exec(body);
  if (fenced) body = fenced[1].trim();
  body = body.replace(/^(?:pull request )?description\s*:\s*/i, "");
  return body
    .split("\n")
    .filter((line) => !/^(co-authored-by|signed-off-by):/i.test(line.trim()))
    .join("\n")
    .trim();
}

export async function draftPullDescription(cwd: string, input: PullDraftInput): Promise<string> {
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), DRAFT_TIMEOUT_MS);
  try {
    const draft = query({
      prompt: pullPrompt(input),
      options: {
        ...quietOptions(cwd),
        abortController,
        model: "sonnet",
        tools: [],
        strictMcpConfig: true,
        maxTurns: 1,
        persistSession: false,
      },
    });
    for await (const message of draft) {
      if (message.type !== "result") continue;
      if (message.subtype !== "success") throw new Error("Claude couldn't draft a description.");
      const cleaned = cleanDescription(message.result);
      if (!cleaned) throw new Error("Claude's draft was empty.");
      return cleaned;
    }
    throw new Error("Claude didn't reply.");
  } finally {
    clearTimeout(timer);
  }
}
