import { createRoot, createSignal } from "solid-js";
import { executeCommand } from "../../core";
import type { SessionPlace } from "../session/feature";
import type { ListedCommand, SavedCommand } from "./commandText";

export type Dialog =
  | { kind: "allow"; place: SessionPlace; name: string; commands: ListedCommand[] }
  /** Without `was` it adds a new one. */
  | { kind: "edit"; folder: string; was: SavedCommand | null }
  | { kind: "suggest"; folder: string }
  | { kind: "running" };

const [dialog, setDialog] = createRoot(() => createSignal<Dialog | null>(null));

export { dialog };
export const openDialog = (next: Dialog) => setDialog(next);
export const closeDialog = () => setDialog(null);

export const editCommands = () =>
  void executeCommand("settings.open", { section: "commands" }).catch((error) =>
    console.error("[commands] could not open the settings", error),
  );
