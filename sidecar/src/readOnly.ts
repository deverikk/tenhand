import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import type { HookCallback, Options } from "@anthropic-ai/claude-agent-sdk";

const PATHS: Record<string, string[]> = { Read: ["file_path"], Grep: ["path", "glob"], Glob: ["path", "pattern"] };

const PATTERNS = new Set(["glob", "pattern"]);

const isInside = (folder: string, path: string) => {
  const way = relative(folder, path);
  return way === "" || (!/^\.\.(?:[\\/]|$)/.test(way) && !isAbsolute(way));
};

export async function whyRefused(
  folder: string,
  own: readonly string[],
  toolName: string,
  input: unknown,
): Promise<string | null> {
  if (own.includes(toolName)) return null;
  const fields = PATHS[toolName];
  if (!fields) return `This review can only read and search files, so ${toolName} can't be used.`;
  const outside = "This review can only look inside the project folder.";
  for (const field of fields) {
    const value = (input as Record<string, unknown> | null)?.[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string") return outside;
    if (PATTERNS.has(field)) {
      if (/^[\\/~]|^[a-z]:|(?:^|[\\/{,])\.\.(?:[\\/},]|$)|[{,](?:[\\/~]|[a-z]:)/i.test(value)) return outside;
      continue;
    }
    if (value.startsWith("~")) return outside;
    const target = resolve(folder, value);
    // By name first, so a share on another computer is never even looked up.
    if (!isInside(folder, target)) return outside;
    const [root, real] = await Promise.all([realpath(folder), realpath(target).catch(() => null)]);
    if (real && !isInside(root, real)) return outside;
  }
  return null;
}

/**
 * Leaves a run with nothing but reading and searching in one folder. The hook decides on every call,
 * also on those a rule in the user's settings would allow, and the folder's own settings aren't read.
 */
export function readOnlyOptions(folder: string, own: readonly string[]): Partial<Options> {
  const check: HookCallback = async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    const refused = await whyRefused(folder, own, input.tool_name, input.tool_input).catch(
      () => "This couldn't be checked, so it isn't allowed.",
    );
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: refused ? "deny" : "allow",
        ...(refused && { permissionDecisionReason: refused }),
      },
    };
  };
  return {
    tools: Object.keys(PATHS),
    settingSources: ["user"],
    strictMcpConfig: true,
    permissionMode: "default",
    canUseTool: async () => ({ behavior: "deny", message: "This review can only read and search files." }),
    hooks: { PreToolUse: [{ hooks: [check] }] },
  };
}
