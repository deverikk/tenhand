import { invoke } from "@tauri-apps/api/core";
import { createSignal } from "solid-js";
import { aboutFile, aboutText, MOST_PICTURES, problemWith, TOO_MANY, type Added } from "./attachments";
import type { PagePart } from "./composerDraft";
import { preparePicture } from "./preparePicture";
import type { Attachment } from "./protocol";
import { linesFrom, takeLines, terminalTile, uncover, type Cover, type LinesFrom } from "./terminalLines";

const SHOWN_AFTER_MS = 500;
const PASTED = "Pasted text";
const PART = "Part of the page";

export interface TrayItem extends Attachment {
  id: string;
  state: "working" | "ready" | "failed";
  /** What is being done to it, or why it can't go. */
  note?: string;
  /** Quick work isn't worth a tile that changes at once. */
  hidden?: boolean;
  /** Pasted text, while it can still be edited. */
  text?: string;
  unsaved?: boolean;
  /** Lines from a terminal whose keys and passwords are covered. Only kept here, never saved. */
  covers?: Cover[];
  /** Its copy belongs to this message alone, so it can go when the attachment does. */
  fresh: boolean;
}

export interface Place {
  cwd: string | null;
  project: string | null;
}

const add = (sessionId: string, id: string, path: string, place: Place) =>
  invoke<Added>("add_attachment", { sessionId, id, path, ...place });

async function store(sessionId: string, id: string, name: string, content: Blob): Promise<string> {
  const headers = { session: sessionId, attachment: id, name: encodeURIComponent(name) };
  return invoke<string>("save_attachment", new Uint8Array(await content.arrayBuffer()), { headers });
}

/** Keeps text the app looked up as an attachment of the session. */
export async function attachText(sessionId: string, name: string, text: string): Promise<Attachment> {
  const path = await store(sessionId, crypto.randomUUID(), `${name}.txt`, new Blob([text]));
  return { kind: "text", name, path, about: aboutText(text) };
}

/** An own copy is kept in a folder with its id. */
const ownId = (path: string) => path.split(/[\\/]/).at(-2) || crypto.randomUUID();

const asAttachment = ({ kind, name, path, about }: Attachment): Attachment => ({
  kind,
  name,
  path,
  ...(about && { about }),
});

/** Points at a project's files where the session works, which is only known once its worktree is made. */
export const relocate = (sessionId: string, attachments: Attachment[], place: Place): Promise<Attachment[]> =>
  Promise.all(
    attachments.map(async (attachment) => {
      if (attachment.kind !== "project") return attachment;
      const found = await add(sessionId, crypto.randomUUID(), attachment.path, place).catch(() => null);
      if (found?.outcome !== "file" && found?.outcome !== "project") return attachment;
      return { ...attachment, kind: found.outcome, path: found.path };
    }),
  );

/** What goes with the next message. */
export function createTray(options: {
  sessionId: string;
  place(): Place;
  /** A folder is only named in the message. */
  onFolder(path: string): void;
}) {
  const { sessionId } = options;
  const [items, setItems] = createSignal<TrayItem[]>([]);
  const [spoken, setSpoken] = createSignal("");
  const working = new Map<string, Promise<void>>();

  const get = (id: string) => items().find((item) => item.id === id);
  const change = (id: string, changes: Partial<TrayItem>) => {
    setItems((all) => all.map((item) => (item.id === id ? { ...item, ...changes } : item)));
  };
  const drop = (id: string) => setItems((all) => all.filter((item) => item.id !== id));
  const discardCopy = (id: string) => void invoke("remove_attachment", { sessionId, id }).catch(() => {});

  const start = (name: string, kind: Attachment["kind"], work: (id: string) => Promise<void>) => {
    const id = crypto.randomUUID();
    setItems((all) => [
      ...all,
      { id, name, kind, path: "", state: "working", note: "Getting it ready", hidden: true, fresh: true },
    ]);
    const timer = setTimeout(() => change(id, { hidden: false }), SHOWN_AFTER_MS);
    const done = work(id)
      .catch((error: unknown) => {
        console.error("[attachments]", error);
        change(id, { state: "failed", note: "Couldn't be read" });
      })
      .finally(() => {
        clearTimeout(timer);
        working.delete(id);
        // Removed before its copy was made.
        if (get(id)) change(id, { hidden: false });
        else discardCopy(id);
        if (get(id)?.state === "ready") setSpoken(`${get(id)!.name} attached`);
      });
    working.set(id, done);
  };

  // One at a time: large photos take a lot of memory while they are redrawn.
  let lastPicture: Promise<void> = Promise.resolve();
  const makePicture = (id: string, name: string, read: () => Promise<Blob>) =>
    (lastPicture = lastPicture.then(() => prepare(id, name, read)));

  const prepare = async (id: string, name: string, read: () => Promise<Blob>) => {
    if (!get(id)) return;
    if (ready().filter(({ kind }) => kind === "image").length >= MOST_PICTURES) {
      return change(id, { state: "failed", note: TOO_MANY });
    }
    try {
      const made = await preparePicture(name, await read(), () => change(id, { note: "Making it smaller" }));
      const path = await store(sessionId, id, made.name, made.content);
      change(id, { state: "ready", name: made.name, path, note: undefined, about: `${made.width} × ${made.height}` });
    } catch (error) {
      console.error("[attachments]", error);
      change(id, { state: "failed", note: "This picture can't be opened" });
    }
  };

  const addPaths = (paths: string[]) => {
    for (const path of paths) {
      start(path.split(/[\\/]/).at(-1) || path, "file", async (id) => {
        const added = await add(sessionId, id, path, options.place());
        const { outcome, name } = added;
        const problem = problemWith(added);
        if (outcome === "folder") {
          drop(id);
          options.onFolder(added.path);
        } else if (problem) change(id, { state: "failed", name, note: problem });
        else if (outcome === "picture") {
          change(id, { kind: "image", name });
          await makePicture(
            id,
            name,
            async () => new Blob([await invoke<ArrayBuffer>("read_picture", { path: added.path })]),
          );
        } else {
          const kind = outcome === "project" ? "project" : "file";
          change(id, { state: "ready", kind, name, path: added.path, note: undefined, about: aboutFile(added) });
        }
      });
    }
  };

  const storeText = async (id: string, text: string) => {
    const path = await store(sessionId, id, `${PASTED}.txt`, new Blob([text]));
    change(id, { path, ...described(id, text), unsaved: get(id)?.text !== text });
  };

  const described = (id: string, text: string): Partial<TrayItem> => {
    const item = get(id);
    const from = linesFrom(item?.about);
    return item && from ? terminalTile(item.name, text, from) : { about: aboutText(text) };
  };

  const addText = (text: string): string => {
    start(PASTED, "text", async (id) => {
      change(id, { text, about: aboutText(text), hidden: false });
      await storeText(id, text);
      change(id, { state: "ready", note: undefined });
    });
    return items().at(-1)!.id;
  };

  const addLines = (terminal: string, lines: string, from?: LinesFrom) => {
    const { text, covers } = takeLines(lines);
    const tile = terminalTile(terminal, text, from);
    start(tile.name, "text", async (id) => {
      change(id, { ...tile, text, covers, hidden: false });
      await storeText(id, text);
      change(id, { state: "ready", note: undefined });
    });
  };

  /** Text the app looks up itself, such as a pull request the message mentions. */
  const addNote = (name: string, read: () => Promise<string>) => {
    if (items().some((item) => item.name === name && item.kind === "text")) return;
    start(name, "text", async (id) => {
      const text = await read();
      change(id, { text });
      await storeText(id, text);
      change(id, { state: "ready", note: undefined });
    });
  };

  /** What the user pointed at in the preview: its words, and a picture beside them. */
  const addPart = ({ name, about, text, picture }: PagePart) => {
    if (text !== undefined) {
      start(name, "text", async (id) => {
        const path = await store(sessionId, id, `${PART}.txt`, new Blob([text]));
        change(id, { state: "ready", note: undefined, path, text, about });
      });
    }
    if (picture) start(`${name}.png`, "image", (id) => makePicture(id, `${name}.png`, async () => picture));
  };

  const remove = (id: string) => {
    const item = get(id);
    if (!item) return;
    drop(id);
    if (item.fresh && !working.has(id)) discardCopy(id);
    setSpoken(`${item.name} removed`);
  };

  const ready = () =>
    items()
      .filter((item) => item.state === "ready")
      .map(asAttachment);

  return {
    items,
    spoken,
    addPaths,
    addText,
    addLines,
    addNote,
    addPart,
    remove,
    ready,
    addPicture: (name: string, content: Blob) =>
      start(name, "image", (id) => makePicture(id, name, async () => content)),

    /** Whether there is anything to send, or will be in a moment. */
    filled: () => items().some((item) => item.state !== "failed"),
    failed: () => items().filter((item) => item.state === "failed").length,

    editText: (id: string, text: string) => change(id, { text, ...described(id, text), unsaved: true }),

    /** Shows what was covered again, and sends it. */
    uncover(id: string) {
      const item = get(id);
      if (item?.text === undefined || !item.covers) return;
      const text = uncover(item.text, item.covers);
      change(id, { text, ...described(id, text), covers: undefined, unsaved: true });
    },

    async textOf(id: string): Promise<string> {
      const item = get(id);
      return item?.text ?? (item ? invoke<string>("read_pasted_text", { path: item.path }) : "");
    },

    /** Waits until everything can go. False when something no longer can, which its tile then says. */
    async settle(): Promise<boolean> {
      await Promise.all(working.values());
      const before = items().filter((item) => item.state === "failed").length;
      for (const { id, text, unsaved } of items()) {
        if (!unsaved) continue;
        if (!text) remove(id);
        else
          await storeText(id, text).catch((error: unknown) => {
            console.error("[attachments]", error);
            change(id, { state: "failed", note: "Couldn't be saved" });
          });
      }
      for (const item of items()) {
        if (item.kind !== "project" || item.state !== "ready") continue;
        // The project may have been switched since, which makes it a file from elsewhere.
        const found = await add(sessionId, item.id, item.path, options.place()).catch(() => null);
        const problem = found ? problemWith(found) : "Couldn't be read";
        if (problem) change(item.id, { state: "failed", note: problem });
        else if (found?.outcome === "file") change(item.id, { kind: "file", path: found.path, fresh: true });
      }
      return items().filter((item) => item.state === "failed").length === before;
    },

    /** Hands the attachments to a message. */
    release(): Attachment[] {
      const attachments = ready();
      for (const item of items()) if (item.state === "failed" && item.fresh) discardCopy(item.id);
      setItems([]);
      return attachments;
    },

    restore: (attachments: readonly Attachment[]) =>
      setItems((all) => [
        ...all,
        ...attachments.map((attachment) => ({
          ...attachment,
          id: crypto.randomUUID(),
          state: "ready" as const,
          fresh: false,
        })),
      ]),

    /** Attachments of a draft, which are still this message box's own unless `kept` elsewhere. One that is gone by now says so. */
    async bringBack(attachments: readonly Attachment[], kept = false) {
      const back = attachments.map((attachment) => ({
        ...attachment,
        id: attachment.kind === "project" ? crypto.randomUUID() : ownId(attachment.path),
        state: "ready" as const,
        fresh: !kept && attachment.kind !== "project",
      }));
      setItems((all) => [...back, ...all]);
      for (const { id, path } of back) {
        const there = await invoke<boolean>("attachment_exists", { path }).catch(() => true);
        if (!there) change(id, { state: "failed", note: "It isn't there anymore" });
      }
    },

    discard() {
      for (const item of items()) if (item.fresh) discardCopy(item.id);
      setItems([]);
    },
  };
}

export type Tray = ReturnType<typeof createTray>;
