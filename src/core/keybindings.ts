import { commands, executeCommand, type Command } from "./commands";

type KeyPress = Pick<KeyboardEvent, "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">;

const PLUS_EXCEPT_LAST_KEY = /\+(?!$)/;

const parse = (binding: string) => {
  const parts = binding.split(PLUS_EXCEPT_LAST_KEY);
  return { key: parts.pop()!, modifiers: parts };
};

export function matchesKeybinding(binding: string, e: KeyPress): boolean {
  const { key, modifiers } = parse(binding);
  return (
    e.ctrlKey === modifiers.includes("Ctrl") &&
    e.shiftKey === modifiers.includes("Shift") &&
    e.altKey === modifiers.includes("Alt") &&
    !e.metaKey &&
    e.key.toUpperCase() === key.toUpperCase()
  );
}

const MODIFIER_KEYS: Record<string, string> = { Ctrl: "Control", Alt: "Alt", Shift: "Shift" };

export const heldModifier = (binding: string): string | undefined => {
  const first = parse(binding).modifiers[0];
  return first && MODIFIER_KEYS[first];
};

export interface PickRequest {
  id: string;
  held?: string;
}

const shortcutFor = (e: KeyboardEvent): Command | undefined =>
  commands
    .all()
    .find((command) => command.keybinding && matchesKeybinding(command.keybinding, e) && (command.enabled?.() ?? true));

export function installKeybindings(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.repeat || e.isComposing) return;
    const command = shortcutFor(e);
    if (!command) return;
    e.preventDefault();
    const work = command.options
      ? executeCommand("palette.pick", {
          id: command.id,
          held: command.holdToPick ? heldModifier(command.keybinding!) : undefined,
        } satisfies PickRequest)
      : command.run(undefined);
    Promise.resolve(work).catch((error) => console.error(`[keybindings] "${command.id}" failed`, error));
  };
  addEventListener("keydown", onKey);
  return () => removeEventListener("keydown", onKey);
}
