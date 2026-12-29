import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { hasManifest, nameOf, names, type Extension, type Look, type Ready } from "./extensions";

export interface Request {
  extension: string;
  permission: string;
  answers: ((allowed: boolean) => void)[];
}

export interface Line {
  at: number;
  kind: "tenhand" | "log" | "error";
  text: string;
}

const MOST_LINES = 500;

export const extensionStore = createRoot(() => {
  const [all, setAll] = createSignal<Extension[]>([]);
  const [loaded, setLoaded] = createSignal(false);
  const [error, setError] = createSignal("");
  const [selected, select] = createSignal<string | null>(null);
  const [requests, setRequests] = createSignal<Request[]>([]);
  const [failures, setFailures] = createSignal<Record<string, string>>({});
  const [lines, setLines] = createSignal<Record<string, Line[]>>({});
  const [updates, setUpdates] = createSignal<Record<string, Look>>({});
  // Asked and put off, until it starts again.
  const putOff = new Set<string>();
  const keyOf = (extension: string, permission: string) => `${extension} ${permission}`;

  const refresh = async () => {
    try {
      setAll(await invoke<Extension[]>("list_extensions"));
      setError("");
    } catch (reason) {
      setError(String(reason));
    } finally {
      setLoaded(true);
    }
  };
  const settle = (extension: string, permission: string | null, allowed: boolean) => {
    const done = (request: Request) =>
      request.extension === extension && (permission === null || request.permission === permission);
    const answered = requests().filter(done);
    setRequests((waiting) => waiting.filter((request) => !done(request)));
    for (const request of answered) for (const answer of request.answers) answer(allowed);
  };
  const get = (id: string) => all().find((extension) => extension.id === id);

  return {
    all,
    get,
    ready: (id: string): Ready | undefined => {
      const extension = get(id);
      return extension && hasManifest(extension) ? extension : undefined;
    },
    loaded,
    error,
    refresh,
    selected,
    select,
    requests,
    requestsOf: (id: string) => requests().filter((request) => request.extension === id),
    allowed: (id: string, permission: string) => get(id)?.allowed[permission],

    /** Resolves once you answered. An extension that isn't allowed gets no second try by itself. */
    async ask(id: string, permission: string): Promise<boolean> {
      const extension = get(id);
      if (!extension?.manifest || !names(extension.manifest, permission)) {
        throw new Error(
          permission.startsWith("network:")
            ? `Add "${permission.slice(8)}" under "network" in tenhand-extension.json first, and say why.`
            : `Add "${permission}" under "permissions" in tenhand-extension.json first, and say why.`,
        );
      }
      const answer = extension.allowed[permission];
      if (answer !== undefined) return answer;
      if (putOff.has(keyOf(id, permission))) return false;
      return new Promise((resolve) => {
        const same = requests().find((request) => request.extension === id && request.permission === permission);
        if (same) same.answers.push(resolve);
        else setRequests((waiting) => [...waiting, { extension: id, permission, answers: [resolve] }]);
      });
    },
    async answer(id: string, permission: string, allowed: boolean | null) {
      if (allowed === null) putOff.add(keyOf(id, permission));
      else {
        await invoke("allow_extension", { id, permission, allowed });
        await refresh();
      }
      settle(id, permission, allowed === true);
    },
    forgetRequests(id: string) {
      settle(id, null, false);
      for (const key of [...putOff]) if (key.startsWith(`${id} `)) putOff.delete(key);
    },

    failure: (id: string) => failures()[id] ?? "",
    setFailure: (id: string, text: string) => setFailures((now) => ({ ...now, [id]: text })),
    lines: (id: string) => lines()[id] ?? [],
    log: (id: string, kind: Line["kind"], text: string) =>
      setLines((now) => ({ ...now, [id]: [...(now[id] ?? []), { at: Date.now(), kind, text }].slice(-MOST_LINES) })),
    clearLines: (id: string) => setLines((now) => ({ ...now, [id]: [] })),

    update: (id: string) => updates()[id],
    async checkForUpdates() {
      for (const extension of all().filter((one) => !one.linked && one.url)) {
        const look = await invoke<Look | null>("look_for_extension_update", { id: extension.id }).catch(() => null);
        if (look) setUpdates((now) => ({ ...now, [extension.id]: look }));
      }
    },

    async add(look: Look) {
      const id = look.linked
        ? await invoke<string>("load_extension_folder", { folder: look.source })
        : await invoke<string>("add_extension", { look: look.id });
      setUpdates(({ [id]: _, ...others }) => others);
      await refresh();
      select(id);
      return id;
    },
    async turn(id: string, on: boolean) {
      await invoke("turn_extension", { id, on });
      await refresh();
    },
    async remove(id: string) {
      const name = nameOf(get(id) ?? { id, manifest: null });
      await invoke("remove_extension", { id });
      await refresh();
      if (selected() === id) select(null);
      return name;
    },
  };
});
