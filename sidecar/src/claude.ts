import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { homedir } from "node:os";
import { query, type Options, type Query, type SettingSource } from "@anthropic-ai/claude-agent-sdk";
import { accountEnv } from "./account.ts";

export const settingSources: SettingSource[] = ["user", "project", "local"];

export function findClaudeExecutable(): string {
  const override = process.env.TENHAND_CLAUDE_PATH;
  if (override) {
    if (!existsSync(override)) throw new Error(`TENHAND_CLAUDE_PATH does not exist: ${override}`);
    return override;
  }
  const name = process.platform === "win32" ? "claude.exe" : "claude";
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    const candidate = join(dir, name);
    if (dir && existsSync(candidate)) return candidate;
  }
  throw new Error("Claude Code executable not found on PATH; set TENHAND_CLAUDE_PATH");
}

export function baseOptions(cwd: string): Options {
  return {
    cwd,
    pathToClaudeCodeExecutable: findClaudeExecutable(),
    settingSources,
    env: accountEnv(process.env),
    // Thinking text is omitted by default; this keeps the model's own thinking mode and only asks for summaries.
    extraArgs: { "thinking-display": "summarized" },
  };
}

const withoutHooks = (settings: Options["settings"]): Pick<Options, "settings" | "settingsDelivery"> => ({
  settings: { ...(typeof settings === "object" && settings), disableAllHooks: true },
  settingsDelivery: "argv",
});

/** For work the user doesn't see as a session, which hooks shouldn't hear about. */
export const quietOptions = (cwd: string): Options => ({ ...baseOptions(cwd), ...withoutHooks(undefined) });

// Answers questions (models, plan limits, how full a session is) without sending a message; close it when done.
export function idleQuery(options: Options = {}): Query {
  return query({
    prompt: never(),
    options: { ...baseOptions(homedir()), ...options, ...withoutHooks(options.settings), persistSession: false },
  });
}

async function* never(): AsyncGenerator<never> {
  await new Promise(() => {});
}
