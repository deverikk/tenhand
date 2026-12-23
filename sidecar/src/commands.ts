import type { SlashCommand } from "@anthropic-ai/claude-agent-sdk";
import { idleQuery } from "./claude.ts";
import type { CommandOption } from "./protocol.ts";

export const commandOptions = (commands: SlashCommand[]): CommandOption[] =>
  commands.map(({ name, description, argumentHint, aliases, builtin }) => ({
    name,
    description,
    hint: argumentHint,
    aliases: aliases ?? [],
    builtin: builtin === true,
  }));

/** What can be typed after a slash in a folder. No connector is started for it. */
export async function listCommands(cwd: string): Promise<CommandOption[]> {
  const idle = idleQuery({ cwd, strictMcpConfig: true });
  try {
    return commandOptions(await idle.supportedCommands());
  } finally {
    idle.close();
  }
}
