import { query } from "@anthropic-ai/claude-agent-sdk";
import { quietOptions } from "./claude.ts";

const DRAFT_TIMEOUT_MS = 120_000;

export function skillPrompt(need: string): string {
  return [
    "Write a Claude Code skill: a short guide, kept in SKILL.md, that Claude opens when a task calls for it.",
    `What it should help with:\n${need}`,
    [
      "Start with frontmatter between two --- lines, with exactly these keys:",
      "name: two or three words in small letters, joined by dashes.",
      'description: one or two sentences on one line that begin with "Use when" and name the situations and the words someone would use.',
    ].join("\n"),
    "Then write the instructions: numbered steps in plain words, only what Claude wouldn't know or do by itself. Keep it under 25 lines. Don't invent files, commands or tools that weren't mentioned.",
    "Reply with the file only: no code fence around it and no other text.",
  ].join("\n\n");
}

export function agentPrompt(need: string): string {
  return [
    "Write a Claude Code subagent: a helper with one kind of job, kept in a Markdown file, that Claude hands work to and gets a report back from.",
    `The job it should do:\n${need}`,
    [
      "Start with frontmatter between two --- lines, with exactly these keys:",
      "name: one or two words in small letters, joined by dashes.",
      'description: one or two sentences on one line that begin with "Use" and say when to hand work to it.',
      "tools: Read, Grep, Glob. Add Edit, Write only if the job is to change files, Bash only if it must run commands, and WebSearch, WebFetch only if it needs the web.",
    ].join("\n"),
    "Then write its instructions, speaking to it as you: how to go about the job, what to leave alone and what to put in the report. Keep it under 20 lines. Don't invent files, commands or tools that weren't mentioned.",
    "Reply with the file only: no code fence around it and no other text.",
  ].join("\n\n");
}

/** Models sometimes put a line or a fence around the file; keep only the file. */
export function cleanSkill(reply: string): string {
  const text = reply.replaceAll("\r\n", "\n").trim();
  const fenced = /^[^\n]*\n*```[^\n]*\n(---\n[\s\S]*)\n```$/.exec(text) ?? /^```[^\n]*\n([\s\S]*)\n```$/.exec(text);
  const file = (fenced ? fenced[1] : text).trim();
  if (!/^---\n[\s\S]*?\n---(\n|$)/.test(file)) throw new Error("Claude's draft couldn't be used. Try again.");
  return `${file}\n`;
}

export async function draftSkill(cwd: string, kind: "skill" | "agent", need: string): Promise<string> {
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), DRAFT_TIMEOUT_MS);
  try {
    const draft = query({
      prompt: kind === "agent" ? agentPrompt(need) : skillPrompt(need),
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
      if (message.subtype !== "success") throw new Error("Claude couldn't draft it.");
      return cleanSkill(message.result);
    }
    throw new Error("Claude didn't reply.");
  } finally {
    clearTimeout(timer);
  }
}
