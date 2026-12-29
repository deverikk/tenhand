import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { storedSettings } from "../../core";

export interface OutputStyle {
  /** What Claude Code calls it. */
  name: string;
  description: string | null;
  origin: "builtIn" | "project" | "yours" | "plugin";
  plugin: string | null;
  path: string | null;
}

export interface Styles {
  added: OutputStyle[];
  /** The one Claude Code's own settings choose. */
  usual: string | null;
}

const builtIn = (name: string, description: string): OutputStyle => ({
  name,
  description,
  origin: "builtIn",
  plugin: null,
  path: null,
});

export const DEFAULT_STYLE = "default";

export const BUILT_IN_STYLES = [
  builtIn(DEFAULT_STYLE, "Gets the work done and tells you briefly"),
  builtIn("Proactive", "Starts right away and asks less"),
  builtIn("Concise", "Short answers, few words"),
  builtIn("Explanatory", "Explains its choices as it works"),
  builtIn("Learning", "Leaves small parts for you to write, and explains"),
];

export function styleLabel(name: string) {
  if (name === DEFAULT_STYLE) return "Default";
  return name.includes(":") && !/\s/.test(name.split(":")[0]) ? name.slice(name.indexOf(":") + 1) : name;
}

export const styleOrigin = (style: OutputStyle) =>
  style.origin === "project" ? "This project" : style.origin === "yours" ? "All projects" : style.plugin;

const ORDER = { builtIn: 0, project: 1, yours: 2, plugin: 3 };
const same = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

/** What to choose from: Claude Code's own first, then the added ones. The nearest of two with one name counts. */
export function stylesOf(styles: Styles | undefined): OutputStyle[] {
  const all = [...BUILT_IN_STYLES];
  const added = [...(styles?.added ?? [])].sort(
    (a, b) => ORDER[a.origin] - ORDER[b.origin] || styleLabel(a.name).localeCompare(styleLabel(b.name)),
  );
  for (const style of added) if (!all.some(({ name }) => name === style.name)) all.push(style);
  return all;
}

/** The style that counts for a choice, and the chosen one when its file isn't there. */
export function resolveStyle(chosen: string | null, styles: Styles | undefined): { name: string; gone: string | null } {
  const wanted = chosen ?? styles?.usual ?? DEFAULT_STYLE;
  if (!styles || stylesOf(styles).some(({ name }) => name === wanted)) return { name: wanted, gone: null };
  return { name: DEFAULT_STYLE, gone: chosen };
}

export const nameTaken = (name: string, styles: Styles | undefined) =>
  stylesOf(styles).find((style) => same(styleLabel(style.name), name.trim()));

/** The style new sessions start with. Null is what Claude Code's own settings say. */
export const styleSettings = storedSettings("tenhand.outputStyle", (raw): { style: string | null } => {
  try {
    const { style } = JSON.parse(raw ?? "{}") as { style?: unknown };
    return { style: typeof style === "string" && style ? style : null };
  } catch {
    return { style: null };
  }
});

export interface NewStyle {
  name: string;
  description: string;
  instructions: string;
  keepCoding: boolean;
}

/** The styles of each folder Claude works in, "" being what counts everywhere. */
export const outputStyles = createRoot(() => {
  const [all, setAll] = createSignal<Record<string, Styles>>({});
  const asked = new Set<string>();
  const read = async (folder: string) => {
    asked.add(folder);
    try {
      const found = await invoke<Styles>("list_output_styles", { folder: folder || null });
      setAll((known) => ({ ...known, [folder]: found }));
    } catch (error) {
      console.error("[styles] could not read the output styles", error);
    }
  };
  return {
    read,
    of(folder: string): Styles | undefined {
      if (!asked.has(folder)) queueMicrotask(() => !asked.has(folder) && void read(folder));
      return all()[folder];
    },
    async create(folder: string, style: NewStyle) {
      await invoke("create_output_style", { folder: folder || null, ...style });
      await read(folder);
    },
  };
});
