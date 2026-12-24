import type { Options } from "@anthropic-ai/claude-agent-sdk";

const REASON =
  "This turn fixes a pull request by itself, so it can't push or use GitHub. Commit your work; Tenhand checks and publishes it.";

const NOWHERE = "tenhand-publishes-this://";

const publishes = /\bgit(?:\.exe)?(?:\s+-\S+(?:\s+[^-\s]\S*)?)*\s+(?:push|send-pack)\b|(?:^|[\s;&|("'`])gh(?:\.exe)?\s/;

/** Whether a tool call would publish something or speak on GitHub. */
export function reachesGithub(toolName: string, input: unknown): boolean {
  if (toolName.startsWith("mcp__")) return /github|pull_request|merge/i.test(toolName);
  const command = (input as { command?: unknown } | null)?.command;
  return typeof command === "string" && publishes.test(command);
}

export const fixingOptions = (budget: number): Partial<Options> => ({
  maxBudgetUsd: budget,
  disallowedTools: ["Bash(git push:*)", "Bash(gh:*)", "PowerShell(git push:*)", "PowerShell(gh:*)"],
  hooks: {
    PreToolUse: [
      {
        hooks: [
          async (input) =>
            input.hook_event_name === "PreToolUse" && reachesGithub(input.tool_name, input.tool_input)
              ? {
                  hookSpecificOutput: {
                    hookEventName: "PreToolUse",
                    permissionDecision: "deny",
                    permissionDecisionReason: REASON,
                  },
                }
              : {},
        ],
      },
    ],
  },
});

/** Makes every push from the session's shell fail, however it is started and also when hooks are off. */
export function fixingEnv(env: Record<string, string | undefined>): Record<string, string> {
  const first = Number(env.GIT_CONFIG_COUNT) || 0;
  const remotes = ["https://", "http://", "ssh://", "git@"];
  return {
    GIT_CONFIG_COUNT: String(first + remotes.length),
    ...Object.fromEntries(
      remotes.flatMap((remote, index) => [
        [`GIT_CONFIG_KEY_${first + index}`, `url.${NOWHERE}${index}/.pushInsteadOf`],
        [`GIT_CONFIG_VALUE_${first + index}`, remote],
      ]),
    ),
    GH_TOKEN: "none",
  };
}
