import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { executeCommand, workspace } from "../../core";
import { board } from "../board";
import {
  currentProject,
  projectFor,
  sessionStatus,
  sessionTitle,
  sessionTurns,
  shownPrompt,
  type SessionSummary,
} from "../session";
import { NotAllowed, type Connected } from "./bridge";
import { boxNow, insertInBox, markBox, replaceInBox, shake } from "./messageBox";
import { showDialog } from "./dialogs";
import {
  accessOf,
  dataKey,
  dataKeys,
  nameOf,
  names,
  paneType,
  parseValue,
  readData,
  saveData,
  settingValues,
  type Ready,
} from "./extensions";
import { extensionStore as store } from "./extensionStore";

export interface Running {
  extension: Ready;
  /** Sends to its open pages, except the one it came from. */
  tell(event: string, payload: unknown, except?: Connected): void;
  run(command: string, args?: unknown): void;
  /** Runs a command you chose, after which it may open something. */
  choose(command: string, args?: unknown): void;
  openPane(pane: string, data?: unknown): void;
  setRows(section: string, rows: Row[]): void;
  setHeight(section: string, height: number): void;
  setBadge(on: boolean): void;
  /** Opens or closes its page over the message box. */
  draw(on: boolean): void;
  setStatus(status: Status | null): void;
  /** You chose something in it a moment ago. */
  inUse(): boolean;
}

export interface Row {
  id: string;
  title: string;
  note: string;
  args: unknown;
}

export interface Status {
  text: string;
  tip: string;
  command: string | null;
}

const MOST_ROWS = 200;
const TALLEST_SECTION = 240;
const TOASTS_PER_MINUTE = 5;

export const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
export const words = (value: unknown, most = 200): string =>
  typeof value === "string" || typeof value === "number" ? String(value).slice(0, most) : "";
const needed = (value: unknown, what: string, most?: number): string => {
  const text = words(value, most);
  if (!text.trim()) throw new Error(`${what} is missing.`);
  return text;
};

export const projectNow = () => {
  const { name, path } = projectFor(currentProject.folder());
  return path ? { name, path } : null;
};

const describe = (session: SessionSummary) => ({
  id: session.id,
  title: sessionTitle(session),
  project: session.folder,
  branch: session.branch,
  status: sessionStatus(session.id) ?? "idle",
  updatedAt: session.updatedAt,
});
const sessions = async () => {
  const all = await executeCommand<SessionSummary[]>("session.list");
  return all.filter((session) => !session.archivedAt).map(describe);
};

const messages = async (sessionId: string) =>
  (await sessionTurns(sessionId)).flatMap((turn) => [
    ...(turn.prompt ? [{ from: "you", text: shownPrompt(turn.prompt) }] : []),
    ...turn.items.flatMap((item) => (item.kind === "text" ? [{ from: "claude", text: item.text }] : [])),
  ]);

const task = ({ id, title, prompt, status, sessionId }: ReturnType<typeof board.cards>[number]) => ({
  id,
  title,
  prompt,
  column: status,
  sessionId,
});

const toasts = new Map<string, number[]>();
function toast(running: Running, given: unknown) {
  const { extension } = running;
  const { title, body, command, args } = record(given);
  const recent = (toasts.get(extension.id) ?? []).filter((at) => at > Date.now() - 60_000);
  if (recent.length >= TOASTS_PER_MINUTE) throw new Error("That's too many notifications in a minute.");
  toasts.set(extension.id, [...recent, Date.now()]);
  const run = words(command);
  if (run) requireCommand(extension, run);
  return executeCommand("extensions.notify", {
    title: `${nameOf(extension)}: ${needed(title, "The title")}`,
    body: words(body, 500),
    open: run
      ? { command: "extensions.run", args: { id: extension.id, command: run, args } }
      : { command: "extensions.show", args: { id: extension.id } },
  });
}

export function requireCommand(extension: Ready, id: string) {
  if (!extension.manifest.adds.commands.some((command) => command.id === id)) {
    throw new Error(`There is no command "${id}" in tenhand-extension.json.`);
  }
}

function requirePane(extension: Ready, id: string) {
  if (!extension.manifest.adds.panes.some((pane) => pane.id === id)) {
    throw new Error(`There is no pane "${id}" in tenhand-extension.json.`);
  }
}

export const settingsNow = async ({ id, manifest }: Ready) => {
  const settings = manifest.adds.settings;
  const keys = settings.filter(({ type }) => type === "key").map((setting) => setting.id);
  const [data, set] = await Promise.all([
    readData(id),
    keys.length ? invoke<string[]>("extension_keys", { id, names: keys }) : [],
  ]);
  return settingValues(settings, data, set);
};

type Call = (running: Running, args: unknown[], from: Connected) => unknown;

const storageKey = (key: unknown) => dataKey(needed(key, "The key", 150));

/** Everything an extension can ask of Tenhand. The second part is the permission it takes. */
const CALLS: Record<string, [Call, string | null]> = {
  send: [(running, [message], from) => running.tell("message", message, from), null],
  toast: [(running, [given]) => toast(running, given), "notifications"],
  fetch: [
    async (running, [given]) => {
      const ask = record(given);
      let origin: string;
      try {
        origin = new URL(needed(ask.url, "The address", 8000)).origin;
      } catch {
        throw new Error(`${words(ask.url)} isn't a whole address, such as https://jira.example.com/rest.`);
      }
      await allow(running.extension, `network:${origin}`);
      return invoke("extension_fetch", { id: running.extension.id, ask });
    },
    null,
  ],
  "commands.run": [
    (running, [id, args]) => {
      requireCommand(running.extension, words(id));
      running.run(words(id), args);
    },
    null,
  ],
  "panes.open": [
    (running, [id, data]) => {
      requirePane(running.extension, words(id));
      if (!running.inUse()) throw new Error("A pane only opens after you chose something in the extension.");
      running.openPane(words(id), data);
    },
    null,
  ],
  "panes.close": [
    (running, [id]) => {
      requirePane(running.extension, words(id));
      workspace.close(paneType(running.extension.id, words(id)));
    },
    null,
  ],
  "sidebar.set": [
    (running, [section, rows]) => {
      if (!running.extension.manifest.adds.sidebar.some(({ id }) => id === section)) {
        throw new Error(`There is no sidebar section "${words(section)}" in tenhand-extension.json.`);
      }
      const all = Array.isArray(rows) ? rows.slice(0, MOST_ROWS).map(record) : [];
      running.setRows(
        words(section),
        all.map(({ id, title, note, args }) => ({ id: words(id), title: words(title), note: words(note, 60), args })),
      );
    },
    null,
  ],
  "sidebar.resize": [
    (running, [section, height]) => {
      if (!running.extension.manifest.adds.sidebar.some(({ id, page }) => id === section && page)) {
        throw new Error(`There is no sidebar section "${words(section)}" with a page in tenhand-extension.json.`);
      }
      if (typeof height !== "number" || !Number.isFinite(height)) throw new Error("The height must be a number.");
      running.setHeight(words(section), Math.min(Math.max(0, Math.round(height)), TALLEST_SECTION));
    },
    null,
  ],
  "messageBox.text": [boxNow, "messageBox.read"],
  "messageBox.mark": [(running, [marks, version]) => markBox(running, marks, version), "messageBox.read"],
  "messageBox.insert": [(_, [text]) => insertInBox(words(text, 200_000)), "messageBox.write"],
  "messageBox.replace": [(_, [change]) => replaceInBox(record(change)), "messageBox.write"],
  "messageBox.show": [
    (running, [on]) => {
      if (!running.extension.manifest.adds.messageBox?.page) {
        throw new Error('Give "messageBox" a "page" in tenhand-extension.json first.');
      }
      running.draw(on !== false);
    },
    "messageBox.draw",
  ],
  "messageBox.shake": [(_, [strength]) => shake(strength), "messageBox.draw"],
  "badge.set": [(running, [on]) => running.setBadge(on === true), null],
  "status.set": [
    (running, [given]) => {
      const { text, tip, command } = record(given);
      if (!words(text).trim()) return running.setStatus(null);
      if (command) requireCommand(running.extension, words(command));
      running.setStatus({ text: words(text, 40), tip: words(tip), command: words(command) || null });
    },
    null,
  ],
  "dialogs.show": [
    (running, [given]) => {
      if (!running.inUse()) throw new Error("A dialog only opens after you chose something in the extension.");
      return showDialog(running.extension, given);
    },
    null,
  ],
  "settings.all": [(running) => settingsNow(running.extension), null],
  "storage.get": [async (running, [key]) => parseValue((await readData(running.extension.id))[storageKey(key)]), null],
  "storage.set": [(running, [key, value]) => saveData(running.extension.id, storageKey(key), value ?? null), null],
  "storage.remove": [(running, [key]) => saveData(running.extension.id, storageKey(key), undefined), null],
  "storage.keys": [async (running) => dataKeys(await readData(running.extension.id)), null],
  "permissions.has": [
    (running, [permission]) =>
      names(running.extension.manifest, words(permission)) &&
      store.allowed(running.extension.id, words(permission)) === true,
    null,
  ],
  "permissions.request": [(running, [permission]) => store.ask(running.extension.id, words(permission)), null],
  "project.current": [projectNow, "project.read"],
  "sessions.list": [sessions, "sessions.read"],
  "sessions.current": [
    async () => {
      const id = await executeCommand<string | null>("session.viewing");
      return (await sessions()).find((session) => session.id === id) ?? null;
    },
    "sessions.read",
  ],
  "sessions.messages": [(_, [id]) => messages(needed(id, "The session")), "chats.read"],
  "sessions.open": [
    async (_, [id]) => {
      if (!(await sessions()).some((session) => session.id === id)) throw new Error("There is no such session.");
      await executeCommand("session.show", { sessionId: id });
    },
    "sessions.read",
  ],
  "sessions.draft": [
    async (_, [prompt]) => {
      const text = needed(prompt, "The message", 200_000);
      await executeCommand("session.new");
      await executeCommand("session.draft", { text });
    },
    "sessions.start",
  ],
  "sessions.start": [
    (_, [prompt]) => executeCommand("session.begin", { prompt: needed(prompt, "The message", 200_000) }),
    "sessions.start",
  ],
  "board.list": [() => board.cards().map(task), "board.read"],
  "board.add": [
    async (_, [given]) => {
      const { title, prompt } = record(given);
      if (!board.project()) throw new Error("No project is open.");
      const draft = { title: needed(title, "The title"), prompt: words(prompt, 200_000) };
      return task(await board.create({ ...draft, planFirst: false, waitsFor: null, autoStart: false }));
    },
    "board.write",
  ],
  "files.list": [
    (running) => invoke("list_extension_files", { id: running.extension.id, cwd: openProject() }),
    "files.read",
  ],
  "files.read": [
    (running, [path]) =>
      invoke("read_extension_file", {
        id: running.extension.id,
        cwd: openProject(),
        path: needed(path, "The path", 1000),
      }),
    "files.read",
  ],
  "links.open": [
    async (_, [url]) => {
      const link = new URL(needed(url, "The link", 8000));
      if (link.protocol !== "https:" && link.protocol !== "http:") throw new Error("Only web links can be opened.");
      await openUrl(link.href);
    },
    "links.open",
  ],
};

function openProject() {
  const project = projectNow();
  if (!project) throw new Error("No project is open.");
  return project.path;
}

async function allow(extension: Ready, permission: string) {
  if (await store.ask(extension.id, permission)) return;
  throw new NotAllowed(
    `You haven't allowed ${nameOf(extension)} to ${accessOf(extension.manifest, permission).wants}.`,
  );
}

export async function answerCall(running: Running, name: string, args: unknown[], from: Connected) {
  if (!Object.hasOwn(CALLS, name)) throw new Error(`Tenhand has no ${name}.`);
  const [call, permission] = CALLS[name];
  if (permission) await allow(running.extension, permission);
  return (await call(running, args, from)) ?? null;
}
