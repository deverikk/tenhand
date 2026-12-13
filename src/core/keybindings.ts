import { commands, executeCommand, type Command } from "./commands";
import { Registry } from "./registry";
import { storedSettings } from "./settings";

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
const KEY_NAMES: Record<string, string> = { " ": "Space", Esc: "Escape" };
const typesText = (key: string) =>
  key.length === 1 ||
  ["Space", "Enter", "Tab", "Backspace", "Delete", "Escape"].includes(key) ||
  key.startsWith("Arrow");

export function keybindingFromEvent(e: KeyPress): string | null {
  if (e.metaKey || Object.values(MODIFIER_KEYS).includes(e.key) || e.key === "Meta" || e.key === "Dead") return null;
  const key = KEY_NAMES[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key);
  if (typesText(key) && !e.ctrlKey && !e.altKey) return null;
  const modifiers = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift"].filter(Boolean);
  return [...modifiers, key].join("+");
}

export const sameKeybinding = (a: string, b: string) => {
  const x = parse(a);
  const y = parse(b);
  return (
    x.key.toUpperCase() === y.key.toUpperCase() &&
    x.modifiers.length === y.modifiers.length &&
    x.modifiers.every((modifier) => y.modifiers.includes(modifier))
  );
};

export const heldModifier = (binding: string): string | undefined => {
  const first = parse(binding).modifiers[0];
  return first && MODIFIER_KEYS[first];
};

export type KeybindingOverrides = Record<string, string | null>;

export function parseKeybindings(raw: string | null): { map: KeybindingOverrides } {
  let stored: unknown;
  try {
    stored = JSON.parse(raw ?? "{}")?.map;
  } catch {
    // A damaged value falls back to the defaults.
  }
  if (typeof stored !== "object" || !stored || Array.isArray(stored)) return { map: {} };
  const kept = Object.entries(stored).filter(
    ([, binding]) => binding === null || (typeof binding === "string" && binding.length > 0),
  );
  return { map: Object.fromEntries(kept) };
}

const overrides = storedSettings("tenhand.keybindings", parseKeybindings);

const without = (map: KeybindingOverrides, id: string) => {
  const { [id]: _, ...rest } = map;
  return rest;
};

const knownCommand = (id: string) => commands.known().find((command) => command.id === id);

const withBinding = (map: KeybindingOverrides, id: string, binding: string | null) => {
  const fallback = knownCommand(id)?.keybinding ?? null;
  const isDefault = binding === fallback || (!!binding && !!fallback && sameKeybinding(binding, fallback));
  return isDefault ? without(map, id) : { ...map, [id]: binding };
};

export const keybindings = {
  overridden: (id: string) => id in overrides.value().map,
  changedCount: () => Object.keys(overrides.value().map).length,
  set: (id: string, binding: string | null) =>
    overrides.update({ map: withBinding(overrides.value().map, id, binding) }),
  take(id: string, binding: string, fromId: string) {
    overrides.update({ map: withBinding(withBinding(overrides.value().map, fromId, null), id, binding) });
  },
  reset: (id: string) => overrides.update({ map: without(overrides.value().map, id) }),
  resetAll: () => overrides.update({ map: {} }),
};

export function keybindingOf(command: Command): string | undefined {
  const map = overrides.value().map;
  return command.id in map ? (map[command.id] ?? undefined) : command.keybinding;
}

export const shortcutOf = (id: string): string | undefined => {
  const command = knownCommand(id);
  return command && keybindingOf(command);
};

export const withShortcut = (label: string, id: string) => {
  const binding = shortcutOf(id);
  return binding ? `${label} (${binding})` : label;
};

export interface FixedShortcut {
  id: string;
  title: string;
  category: string;
  bindings: string[];
  unlisted?: boolean;
}

export const fixedShortcuts = new Registry<FixedShortcut>("fixed shortcut");

export type KeybindingOwner = { title: string; commandId: string } | { title: string; fixed: true };

export function keybindingOwner(binding: string, exceptId?: string): KeybindingOwner | null {
  const command = commands.known().find((known) => {
    const current = known.id !== exceptId && keybindingOf(known);
    return current && sameKeybinding(current, binding);
  });
  if (command) return { title: command.title, commandId: command.id };
  const fixed = fixedShortcuts.all().find((shortcut) => shortcut.bindings.some((b) => sameKeybinding(b, binding)));
  return fixed ? { title: fixed.title, fixed: true } : null;
}

export interface PickRequest {
  id: string;
  held?: string;
}

const shortcutFor = (e: KeyboardEvent): Command | undefined =>
  commands.all().find((command) => {
    const binding = keybindingOf(command);
    return binding && matchesKeybinding(binding, e) && (command.enabled?.() ?? true);
  });

export function installKeybindings(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.repeat || e.isComposing) return;
    const command = shortcutFor(e);
    if (!command) return;
    e.preventDefault();
    const work = command.options
      ? executeCommand("palette.pick", {
          id: command.id,
          held: command.holdToPick ? heldModifier(keybindingOf(command)!) : undefined,
        } satisfies PickRequest)
      : command.run(undefined);
    Promise.resolve(work).catch((error) => console.error(`[keybindings] "${command.id}" failed`, error));
  };
  addEventListener("keydown", onKey);
  return () => removeEventListener("keydown", onKey);
}
