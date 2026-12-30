import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import type { ListedCommand, SavedCommand, Suggested } from "./commandText";

interface Found {
  commands: ListedCommand[];
  /** Why the file couldn't be read. */
  problem: string | null;
}

/** The project's own folder is left out of what is saved. */
const whole = <T extends SavedCommand>(command: T): T => ({ ...command, folder: command.folder ?? "" });

/** The saved commands of the project each folder belongs to. */
export const commandStore = createRoot(() => {
  const [found, setFound] = createSignal<Record<string, Found>>({});

  const look = async (folder: string): Promise<Found> => {
    const next = await invoke<ListedCommand[] | null>("run_commands", { folder }).then(
      (commands): Found => ({ commands: (commands ?? []).map(whole), problem: null }),
      (error): Found => ({ commands: [], problem: String(error) }),
    );
    if (JSON.stringify(found()[folder]) !== JSON.stringify(next)) setFound((all) => ({ ...all, [folder]: next }));
    return next;
  };
  /** A project's worktrees share its commands, so every folder is looked at again. */
  const change = async (command: string, args: Record<string, unknown>) => {
    await invoke(command, args);
    await Promise.all(Object.keys(found()).map(look));
  };

  return {
    of: (folder: string): ListedCommand[] => found()[folder]?.commands ?? [],
    problem: (folder: string) => found()[folder]?.problem ?? null,
    look,
    allow: (folder: string, commands: SavedCommand[]) => change("allow_run_commands", { folder, commands }),
    save: (folder: string, was: string | null, command: SavedCommand) =>
      change("save_run_command", { folder, was, command }),
    add: (folder: string, commands: SavedCommand[]) => change("add_run_commands", { folder, commands }),
    remove: (folder: string, name: string) => change("remove_run_command", { folder, name }),
    move: (folder: string, name: string, index: number) => change("move_run_command", { folder, name, index }),
    suggest: async (folder: string): Promise<Suggested> => {
      const { launch, others, problem } = await invoke<Suggested>("suggest_run_commands", { folder });
      return { launch: launch.map(whole), others: others.map(whole), problem };
    },
  };
});
