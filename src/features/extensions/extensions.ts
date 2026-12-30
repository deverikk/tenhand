import { invoke } from "@tauri-apps/api/core";
import type { ColorName } from "./colors";

export interface Pane {
  id: string;
  title: string;
  page: string;
  place: "right" | "bottom" | "center";
}

export interface Command {
  id: string;
  title: string;
  description: string | null;
  shortcut: string | null;
  palette: boolean;
}

export interface MenuItem {
  command: string;
  title: string | null;
}

export type Setting = { id: string; label: string; description: string | null } & (
  | { type: "text"; default: string; placeholder: string | null }
  | { type: "switch"; default: boolean }
  | { type: "choice"; options: string[]; default: string | null }
  | { type: "key" }
);

export interface ThemeColors {
  id: string;
  title: string;
  base: "light" | "dark";
  colors: Partial<Record<ColorName, string>>;
}

export interface FileIcons {
  id: string;
  title: string;
  file: string | null;
  folder: string | null;
  folderOpen: string | null;
  names: Record<string, string>;
  extensions: Record<string, string>;
  folders: Record<string, string>;
}

export interface Manifest {
  id: string;
  name: string;
  version: string;
  tenhand: number;
  description: string;
  author: string;
  icon: string | null;
  main: string | null;
  permissions: Record<string, string>;
  network: Record<string, string>;
  adds: {
    panes: Pane[];
    commands: Command[];
    menus: { session: MenuItem[]; chat: MenuItem[]; card: MenuItem[] };
    activityBar: { title: string; pane: string | null; command: string | null } | null;
    sidebar: { id: string; title: string; page: string | null; command: string | null }[];
    settings: Setting[];
    themes: ThemeColors[];
    fileIcons: FileIcons[];
    messageBox: { page: string | null; spelling: boolean } | null;
  };
}

export type Problem = { kind: "newerTenhand" } | { kind: "broken"; message: string };

export interface Extension {
  id: string;
  folder: string;
  linked: boolean;
  enabled: boolean;
  source: string;
  url: string | null;
  manifest: Manifest | null;
  problem: Problem | null;
  allowed: Record<string, boolean>;
}

export type Ready = Extension & { manifest: Manifest };

export interface Look {
  id: number;
  manifest: Manifest | null;
  problem: Problem | null;
  source: string;
  url: string | null;
  files: number;
  installed: string | null;
  linked: boolean;
}

export const FILE = "tenhand-extension.json";
const NETWORK = "network:";
const PANE = "extension:";

export const nameOf = (extension: Pick<Extension, "id" | "manifest">) => extension.manifest?.name ?? extension.id;

export const initials = (name: string) => {
  const words = name.split(/[\s-]+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2);
  return letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase();
};

export const paneType = (extension: string, pane: string) => `${PANE}${extension}/${pane}`;

export function paneOf(typeId: string): { extension: string; pane: string } | null {
  if (!typeId.startsWith(PANE)) return null;
  const [extension, pane] = typeId.slice(PANE.length).split("/");
  return pane ? { extension, pane } : null;
}

export const problemText = (problem: Problem) =>
  problem.kind === "newerTenhand" ? "It's made for a newer Tenhand." : problem.message;

const ABOUT: Record<string, { title: string; wants: string }> = {
  "sessions.read": { title: "See your sessions", wants: "see your sessions" },
  "sessions.start": { title: "Start a session", wants: "start sessions" },
  "chats.read": { title: "Read your chats", wants: "read your chats" },
  "board.read": { title: "See the board", wants: "see the board" },
  "board.write": { title: "Add to the board", wants: "add tasks to the board" },
  "project.read": { title: "Know the project you're in", wants: "know which project you're in" },
  "files.read": { title: "Read files in your projects", wants: "read files in your projects" },
  "links.open": { title: "Open links in your browser", wants: "open links in your browser" },
  notifications: { title: "Show notifications", wants: "show notifications" },
  "messageBox.read": { title: "Read what you write", wants: "read what you write in the message box" },
  "messageBox.write": { title: "Change what you write", wants: "change what you write in the message box" },
  "messageBox.draw": { title: "Draw over the message box", wants: "draw over the message box" },
};

export const hostOf = (origin: string) => origin.replace(/^https:\/\//, "");

export interface Access {
  permission: string;
  title: string;
  /** Ends "Name wants to …". */
  wants: string;
  why: string;
  host: string | null;
}

export function accessOf(manifest: Manifest, permission: string): Access {
  if (permission.startsWith(NETWORK)) {
    const origin = permission.slice(NETWORK.length);
    const host = hostOf(origin);
    return { permission, title: `Reach ${host}`, wants: `reach ${host}`, why: manifest.network[origin] ?? "", host };
  }
  const about = ABOUT[permission] ?? { title: permission, wants: permission };
  return { permission, ...about, why: manifest.permissions[permission] ?? "", host: null };
}

export const accessList = (manifest: Manifest): Access[] =>
  [...Object.keys(manifest.permissions), ...Object.keys(manifest.network).map((origin) => NETWORK + origin)].map(
    (permission) => accessOf(manifest, permission),
  );

export const names = (manifest: Manifest, permission: string) =>
  accessList(manifest).some((access) => access.permission === permission);

export function newAccess(before: Manifest | null, after: Manifest): Access[] {
  return accessList(after).filter(({ permission }) => !before || !names(before, permission));
}

const count = (many: number, one: string, more = `${one}s`) => (many === 1 ? `1 ${one}` : `${many} ${more}`);

export interface Part {
  kind: "pane" | "command" | "menu" | "sidebar" | "setting" | "theme" | "icons" | "messageBox";
  title: string;
  about: string;
}

export function partsOf({ adds }: Manifest): Part[] {
  const titles = new Map(adds.commands.map((command) => [command.id, command.title]));
  const items = (["session", "chat", "card"] as const).flatMap((menu) =>
    adds.menus[menu].map((item) => ({ menu, title: item.title ?? titles.get(item.command) ?? item.command })),
  );
  const where = { session: "a session's menu", chat: "the chat's menu", card: "a task's menu" };
  const kinds = { text: "Text", switch: "a switch", choice: "a choice", key: "a key" };
  const parts: (Part | false)[] = [
    adds.panes.length > 0 && {
      kind: "pane",
      title: count(adds.panes.length, "pane"),
      about: adds.panes.map((pane) => pane.title).join(", "),
    },
    adds.commands.length > 0 && {
      kind: "command",
      title: count(adds.commands.length, "command"),
      about: adds.commands.map((command) => command.title).join(", "),
    },
    items.length > 0 && {
      kind: "menu",
      title: count(items.length, "menu item"),
      about: items.map((item) => `${item.title}, in ${where[item.menu]}`).join("; "),
    },
    adds.sidebar.length > 0 && {
      kind: "sidebar",
      title: count(adds.sidebar.length, "sidebar section"),
      about: adds.sidebar.map((section) => section.title).join(", "),
    },
    adds.settings.length > 0 && {
      kind: "setting",
      title: count(adds.settings.length, "setting"),
      about: adds.settings.map((setting) => `${setting.label} (${kinds[setting.type].toLowerCase()})`).join(", "),
    },
    adds.themes.length > 0 && {
      kind: "theme",
      title: count(adds.themes.length, "theme"),
      about: adds.themes.map((theme) => theme.title).join(", "),
    },
    adds.fileIcons.length > 0 && {
      kind: "icons",
      title: "File icons",
      about: adds.fileIcons.map((icons) => icons.title).join(", "),
    },
    !!adds.messageBox && {
      kind: "messageBox",
      title: "The message box",
      about:
        [adds.messageBox.page && "effects over it", adds.messageBox.spelling && "its own spelling check"]
          .filter(Boolean)
          .join(", ") || "works with what you write",
    },
  ];
  return parts.filter((part) => part !== false);
}

export function shortParts(manifest: Manifest): string {
  const { panes, commands, themes, fileIcons } = manifest.adds;
  const parts = [
    panes.length && (panes.length === 1 ? "Pane" : `${panes.length} panes`),
    commands.length && count(commands.length, "command"),
    themes.length && count(themes.length, "theme"),
    fileIcons.length && "File icons",
  ].filter(Boolean);
  return parts.join(", ") || "Runs by itself";
}

/** Below zero when `a` is the older version. */
export function compareVersions(a: string, b: string): number {
  const numbers = (version: string) => version.split(/[.+-]/).map((part) => Number.parseInt(part, 10) || 0);
  const [x, y] = [numbers(a), numbers(b)];
  for (let at = 0; at < Math.max(x.length, y.length); at++) {
    if ((x[at] ?? 0) !== (y[at] ?? 0)) return (x[at] ?? 0) - (y[at] ?? 0);
  }
  return 0;
}

export const idFrom = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export const isId = (id: string) => /^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(id) && id.length <= 64;

type SettingValues = Record<string, string | boolean>;

const SETTING = "setting:";
const DATA = "data:";
export const settingKey = (id: string) => SETTING + id;
export const dataKey = (key: string) => DATA + key;

export function parseValue(raw: string | undefined): unknown {
  try {
    return raw === undefined ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

/** What each setting is now. A key only says whether it is set. */
export function settingValues(settings: Setting[], data: Record<string, string>, keys: string[]): SettingValues {
  const value = (setting: Setting): string | boolean => {
    if (setting.type === "key") return keys.includes(setting.id);
    const kept = parseValue(data[settingKey(setting.id)]);
    if (setting.type === "switch") return typeof kept === "boolean" ? kept : setting.default;
    if (setting.type === "text") return typeof kept === "string" ? kept : setting.default;
    const chosen = typeof kept === "string" && setting.options.includes(kept) ? kept : setting.default;
    return chosen ?? setting.options[0] ?? "";
  };
  return Object.fromEntries(settings.map((setting) => [setting.id, value(setting)]));
}

export const dataKeys = (data: Record<string, string>) =>
  Object.keys(data)
    .filter((key) => key.startsWith(DATA))
    .map((key) => key.slice(DATA.length));

export const readData = (id: string) => invoke<Record<string, string>>("extension_data", { id });
export const saveData = (id: string, key: string, value: unknown) =>
  invoke("save_extension_data", { id, key, value: value === undefined ? null : JSON.stringify(value) });

export const hasManifest = (extension: Extension): extension is Ready => !!extension.manifest;
