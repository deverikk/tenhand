import { Registry } from "./registry";

export type Capability = "fs.write" | "shell" | "network" | "git.push" | "secrets";

export interface Command<Args = any, Result = unknown> {
  id: string;
  title: string;
  category?: string;
  keybinding?: string;
  capabilities?: Capability[];
  run(args: Args): Result | Promise<Result>;
}

export const commands = new Registry<Command>("command");

export async function executeCommand<Result = unknown>(id: string, args?: unknown): Promise<Result> {
  const command = commands.get(id);
  if (!command) throw new Error(`Unknown command "${id}"`);
  return (await command.run(args)) as Result;
}
