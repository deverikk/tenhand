import { invoke } from "@tauri-apps/api/core";
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { configProject } from "./configProject";
import { change } from "./news";
import { sameData } from "./pageHelpers";
import { isStale, nameOf, type Installed, type Offered, type PluginLook, type Scope, type Source } from "./plugins";

interface Found {
  installed: Installed[];
  offered: Offered[];
  sources: Source[];
}

interface Done {
  commit: string | null;
  source: string | null;
  upToDate: boolean;
}

export type Fresh = { what: "added" | "removed" | "updated"; id: string; scope: Scope; moved?: boolean };

const SKIPPED = "tenhand.pluginsSkipped";

function readSkipped(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(SKIPPED) ?? "{}");
  } catch {
    return {};
  }
}

export const pluginStore = createRoot(() => {
  const [found, setFound] = createSignal<Found | null>(null, sameData);
  const [error, setError] = createSignal<string | null>(null);
  const [fresh, setFresh] = createSignal<Fresh | null>(null);
  const [skipped, setSkipped] = createSignal(readSkipped());
  const [working, setWorking] = createSignal<string | null>(null);
  const [unreachable, setUnreachable] = createSignal<Record<string, string>>({});
  const tried = new Set<string>();
  const folder = configProject.folder;

  const refresh = async () => {
    const asked = folder();
    try {
      const answer = await invoke<Found>("list_plugins", { folder: asked || null });
      if (asked !== folder()) return;
      setFound(answer);
      setError(null);
    } catch (reason) {
      if (asked === folder()) setError(String(reason));
    }
  };
  createEffect(
    on(folder, () => {
      setFound(null);
      setFresh(null);
      void refresh();
    }),
  );

  const ask = async (about: string, request: Record<string, unknown>) => {
    setWorking(about);
    try {
      return await change<Done>("change_plugins", { folder: folder() || null, ask: request });
    } finally {
      setWorking(null);
      await refresh();
    }
  };
  const skip = (id: string, version: string) => {
    setSkipped((all) => ({ ...all, [id]: version }));
    localStorage.setItem(SKIPPED, JSON.stringify(skipped()));
  };

  const check = async (names: string[]) => {
    for (const name of names) {
      try {
        await ask(name, { kind: "checkSource", name });
        setUnreachable(({ [name]: _, ...rest }) => rest);
      } catch (reason) {
        setUnreachable((all) => ({ ...all, [name]: String(reason) }));
      }
    }
  };

  return {
    installed: () => found()?.installed ?? [],
    offered: () => found()?.offered ?? [],
    sources: () => found()?.sources ?? [],
    loaded: () => found() !== null,
    error,
    refresh,
    fresh,
    clearFresh: () => setFresh(null),
    /** The plugin or source that Claude Code is changing now. */
    working,
    unreachable,
    check,
    /** Each at most once while the app is open, as it asks the network. */
    async checkStale() {
      await refresh();
      const stale = (found()?.sources ?? []).filter((source) => isStale(source) && !tried.has(source.name));
      stale.forEach(({ name }) => tried.add(name));
      await check(stale.map(({ name }) => name));
    },
    look: (id: string, which: "offered" | "installed" | "update") =>
      invoke<PluginLook>("look_in_plugin", { id, folder: folder() || null, which }),
    newer: ({ id, newer }: Installed) => (newer && skipped()[id] !== newer ? newer : null),
    skip,
    /** `seen` is the commit you looked at, to notice when another one came. */
    async add(id: string, scope: Scope, seen: string | null) {
      const { commit } = await ask(id, { kind: "install", id, scope });
      setFresh({ what: "added", id, scope, moved: !!seen && !!commit && seen !== commit });
    },
    async remove({ id, scope }: Pick<Installed, "id" | "scope">) {
      await ask(id, { kind: "remove", id, scope });
      setFresh({ what: "removed", id, scope });
    },
    async turn({ id, switch: scope }: Installed, on: boolean) {
      await ask(id, { kind: "turn", id, scope, on });
    },
    async update({ id, scope }: Installed, version: string, seen: string | null) {
      const { commit, upToDate } = await ask(id, { kind: "update", id, scope });
      if (upToDate) {
        skip(id, version);
        throw new Error(`Claude Code says you already have the latest ${nameOf(id)}.`);
      }
      setFresh({ what: "updated", id, scope, moved: !!seen && !!commit && seen !== commit });
    },
    addSource: (from: string) => ask("", { kind: "addSource", from }),
    async removeSource(name: string) {
      await ask(name, { kind: "removeSource", name });
      setUnreachable(({ [name]: _, ...rest }) => rest);
      setFresh(null);
    },
  };
});
