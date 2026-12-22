import { invoke } from "@tauri-apps/api/core";
import { createMemo, createRoot, createSignal } from "solid-js";
import type { SessionPull, Unreachable } from "./pullMarks";

const FRESH_FOR = 60_000;

const reasonOf = (error: unknown): Unreachable => {
  const kind = (error as { kind?: string } | null)?.kind;
  return kind === "signedOut" || kind === "offline" ? kind : "other";
};

const keyOf = (pull: SessionPull) => `${pull.repo}#${pull.number}`;

export const sessionPulls = createRoot(() => {
  const [pulls, setPulls] = createSignal<SessionPull[]>([]);
  const [unreachable, setUnreachable] = createSignal<Unreachable | null>(null);
  const bySession = createMemo(() => {
    const found = new Map<string, SessionPull[]>();
    for (const pull of pulls()) found.set(pull.sessionId, [...(found.get(pull.sessionId) ?? []), pull]);
    return found;
  });
  const asked = new Map<string, number>();
  const asking = new Map<string, Promise<void>>();
  // Ones GitHub gave no answer about, such as in a repository out of reach, so they aren't asked about nonstop.
  const seen = new Set<string>();

  const load = async () => {
    try {
      setPulls(await invoke<SessionPull[]>("session_pulls"));
    } catch (error) {
      console.error("[pulls] could not load the pull requests of sessions", error);
    }
  };

  const ask = async (folder: string) => {
    asked.set(folder, Date.now());
    try {
      await invoke("refresh_session_pulls", { folder });
      setUnreachable(null);
    } catch (error) {
      asked.delete(folder);
      setUnreachable(reasonOf(error));
    }
    await load();
  };

  const refresh = (folder: string, force = false): Promise<void> => {
    if (!folder) return Promise.resolve();
    const under = asking.get(folder);
    if (under) return force ? under.then(() => refresh(folder, true)) : under;
    if (!force && Date.now() - (asked.get(folder) ?? 0) < FRESH_FOR) return Promise.resolve();
    const work = ask(folder).finally(() => asking.delete(folder));
    asking.set(folder, work);
    return work;
  };

  const link = async (
    folder: string,
    pull: Pick<SessionPull, "sessionId" | "repo" | "number">,
    source: "opened" | "added" | "removed",
  ) => {
    await invoke("link_session_pull", { ...pull, source });
    await load();
    if (source !== "removed") await refresh(folder, true);
  };

  return {
    of: (sessionId: string) => (unreachable() === "signedOut" ? [] : (bySession().get(sessionId) ?? [])),
    unreachable,
    refresh,
    link,
    /** Reads the links again, and asks GitHub at once about any it hasn't described yet. */
    async reload(folderOf: (sessionId: string) => string) {
      await load();
      const fresh = pulls().filter((pull) => !pull.mark && !seen.has(keyOf(pull)));
      for (const pull of fresh) seen.add(keyOf(pull));
      await Promise.all(
        [...new Set(fresh.map((pull) => folderOf(pull.sessionId)))].map((folder) => refresh(folder, true)),
      );
    },
  };
});
