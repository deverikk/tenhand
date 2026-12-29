import { invoke } from "@tauri-apps/api/core";
import { createSignal } from "solid-js";
import { createStore, reconcile } from "solid-js/store";

export interface RepoAccount {
  /** Null while only one account is signed in. */
  login: string | null;
  accounts: string[];
  /** Those that could each be the one, when only the person can say. */
  ask: string[];
}

export function createRepoAccounts(call: typeof invoke = invoke) {
  const [known, setKnown] = createStore<Record<string, RepoAccount>>({});
  const [changes, setChanges] = createSignal(0);
  const asked = new Set<string>();
  const keyOf = (repo: string) => repo.toLowerCase();

  async function load(repo: string) {
    const key = keyOf(repo);
    asked.add(key);
    try {
      setKnown(key, reconcile(await call<RepoAccount>("github_repo_account", { repo })));
    } catch (error) {
      asked.delete(key);
      console.error("[github] could not read a project's account", error);
    }
  }

  return {
    /** Which account a repository uses. */
    of(repo: string | null | undefined): RepoAccount | undefined {
      if (!repo) return undefined;
      if (!asked.has(keyOf(repo))) {
        asked.add(keyOf(repo));
        queueMicrotask(() => void load(repo));
      }
      return known[keyOf(repo)];
    },
    load,
    /** Goes up whenever a repository may be read as someone else. */
    changes,
    async use(repo: string | null, login: string) {
      await call("github_use_account", { repo, login });
      await this.changed();
    },
    async changed() {
      const repos = Object.keys(known);
      asked.clear();
      await Promise.all(repos.map(load));
      setChanges((count) => count + 1);
    },
  };
}

export const repoAccounts = createRepoAccounts();
