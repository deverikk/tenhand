import { execFile } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { findClaudeExecutable } from "./claude.ts";

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const LIMIT_MS = 10 * 60 * 1000;

const OPT_OUTS = ["DISABLE_AUTOUPDATER", "DISABLE_UPDATES"];

const isOn = (value: unknown) => /^(1|true|yes|on)$/i.test(String(value ?? "").trim());

/** Whether the user lets Claude Code update itself, going by its environment and the "env" of its settings. */
export function updatesAllowed(env: NodeJS.ProcessEnv, settingsEnv: Record<string, unknown> = {}): boolean {
  if (env.TENHAND_CLAUDE_PATH) return false;
  // Claude Code and its apps turn updates off for what they start, which isn't the user's choice.
  const own = isOn(env.CLAUDECODE) ? {} : env;
  return !OPT_OUTS.some((name) => isOn(own[name]) || isOn(settingsEnv[name]));
}

function settingsEnv(): Record<string, unknown> {
  try {
    const folder = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
    return JSON.parse(readFileSync(join(folder, "settings.json"), "utf8")).env ?? {};
  } catch {
    return {};
  }
}

/** Changes whenever another Claude Code is installed in place of this one. */
export function installedClaude(): string {
  const program = findClaudeExecutable();
  const { mtimeMs, size } = statSync(program);
  return `${program}|${mtimeMs}|${size}`;
}

function update(): Promise<void> {
  return new Promise((resolve) => {
    execFile(
      findClaudeExecutable(),
      ["update"],
      { cwd: homedir(), timeout: LIMIT_MS, windowsHide: true },
      (error, _stdout, stderr) => {
        if (error) console.error(`[updates] could not update Claude Code: ${stderr.trim() || error.message}`);
        resolve();
      },
    ).stdin?.end();
  });
}

/**
 * New models come with new versions of Claude Code, which only updates itself while it's used in a terminal.
 * `checked` runs after every check, whether or not there was something new.
 */
export function keepClaudeCurrent(checked: () => void) {
  const check = async () => {
    try {
      if (updatesAllowed(process.env, settingsEnv())) await update();
      checked();
    } catch (error) {
      console.error(`[updates] ${error instanceof Error ? error.message : error}`);
    }
  };
  void check();
  setInterval(() => void check(), CHECK_EVERY_MS).unref();
}
