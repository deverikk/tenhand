import { invoke } from "@tauri-apps/api/core";
import { createSignal } from "solid-js";

// Named one by one: the others hold folders, drafts and comments.
const SETTINGS = [
  "appearance",
  "keybindings",
  "notifications",
  "awake",
  "closing",
  "review",
  "editor",
  "setup",
  "sidebarShown",
] as const;

// An editor picked by hand comes with a path and arguments typed by the user.
const editorKind = (value: { editor?: { kind?: unknown } } | null) => ({ kind: value?.editor?.kind ?? "default" });

export function describeSettings(read: (key: string) => string | null): string {
  return SETTINGS.map((name) => {
    const raw = read(`tenhand.${name}`);
    if (raw === null) return `${name}: default`;
    try {
      const value = JSON.parse(raw);
      return `${name}: ${JSON.stringify(name === "editor" ? editorKind(value) : value)}`;
    } catch {
      return `${name}: damaged`;
    }
  }).join("\n");
}

const [text, setText] = createSignal<string>();
const [reading, setReading] = createSignal(false);
const [failed, setFailed] = createSignal(false);

async function read() {
  if (reading()) return;
  setReading(true);
  setFailed(false);
  try {
    const settings = describeSettings((key) => localStorage.getItem(key));
    setText(await invoke<string>("read_diagnostics", { settings }));
  } catch (error) {
    console.error("[setup] could not gather the diagnostics", error);
    setFailed(true);
  } finally {
    setReading(false);
  }
}

export const diagnostics = { text, reading, failed, read, clear: () => setText() };
