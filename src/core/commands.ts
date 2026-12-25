import { createSignal, type Component } from "solid-js";
import type { Disposable } from "./disposable";
import { ownWindow, runInMain } from "./ownWindow";
import { Registry } from "./registry";

export type Capability = "fs.write" | "shell" | "network" | "git.push" | "secrets";

export interface CommandOption {
  label: string;
  detail?: string;
  current?: boolean;
  args: unknown;
}

export interface Command<Args = any, Result = unknown> {
  id: string;
  title: string;
  description?: string;
  category?: string;
  keybinding?: string;
  icon?: Component;
  capabilities?: Capability[];
  // Shown in the command palette. It runs without arguments, or with the args of the option picked.
  palette?: boolean;
  holdToPick?: boolean;
  enabled?(): boolean;
  options?(): CommandOption[] | Promise<CommandOption[]>;
  run(args: Args): Result | Promise<Result>;
}

class CommandRegistry extends Registry<Command> {
  private readonly seen = new Map<string, Command>();
  private readonly seenVersion = createSignal(0);

  override register(command: Command): Disposable {
    const registered = super.register(command);
    this.seen.set(command.id, command);
    this.seenVersion[1]((v) => v + 1);
    return registered;
  }

  // Includes commands whose pane has closed since, so their shortcuts stay listed.
  known(): Command[] {
    this.seenVersion[0]();
    return [...this.seen.values()];
  }
}

export const commands = new CommandRegistry("command");

export async function executeCommand<Result = unknown>(id: string, args?: unknown): Promise<Result> {
  const command = commands.get(id);
  if (!command && ownWindow) return runInMain<Result>(id, args);
  if (!command) throw new Error(`Unknown command "${id}"`);
  return (await command.run(args)) as Result;
}
