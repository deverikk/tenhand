import { invoke } from "@tauri-apps/api/core";
import { createEffect, createRoot, createSignal } from "solid-js";
import { createStore } from "solid-js/store";
import { samePath } from "./paths";
import { projectKey } from "./projects";
import type { EffortLevel, SessionMode } from "./protocol";
import { runs } from "./runs";

export interface ProjectDefaults {
  model: string | null;
  effort: EffortLevel | null;
  permissionMode: SessionMode | null;
  place: "worktree" | "checkout" | null;
  outputStyle: string | null;
  /** Where Claude starts, when that isn't the project's own folder. */
  startFolder: string | null;
}

const NOTHING_SET: ProjectDefaults = {
  model: null,
  effort: null,
  permissionMode: null,
  place: null,
  outputStyle: null,
  startFolder: null,
};

/** What new sessions and cards of each project start with. */
export const projectSettings = createRoot(() => {
  const [all, setAll] = createStore<Record<string, ProjectDefaults>>({});
  const loading = new Map<string, Promise<void>>();

  const load = (folder: string | null) => {
    const key = projectKey(folder);
    if (!key) return Promise.resolve();
    let started = loading.get(key);
    if (!started) {
      started = invoke<ProjectDefaults>("project_defaults", { folder }).then(
        (found) => setAll(key, { ...NOTHING_SET, ...found }),
        (error) => console.error("[projects] could not read the project's settings", error),
      );
      loading.set(key, started);
    }
    return started;
  };

  return {
    load,
    loaded: (folder: string | null) => !projectKey(folder) || !!all[projectKey(folder)],
    of(folder: string | null): ProjectDefaults {
      const known = all[projectKey(folder)];
      if (!known) queueMicrotask(() => void load(folder));
      return known ?? NOTHING_SET;
    },
    async change(folder: string, changes: Partial<ProjectDefaults>) {
      await load(folder);
      const key = projectKey(folder);
      const before = { ...NOTHING_SET, ...all[key] };
      const defaults = { ...before, ...changes };
      setAll(key, defaults);
      try {
        await invoke("save_project_defaults", { folder, defaults });
      } catch (error) {
        setAll(key, before);
        throw error;
      }
    },
  };
});

/** Where new sessions of a project start, when that isn't its own folder. */
export function startFolderOf(folder: string | null) {
  const { startFolder } = projectSettings.of(folder);
  return startFolder && folder && !samePath(startFolder, folder) ? startFolder : null;
}

/** The sessions still working with the variables a project had before they changed. */
export const oldVariables = createRoot(() => {
  const [behind, setBehind] = createSignal<Record<string, string[]>>({});
  createEffect(() => {
    const entries = Object.entries(behind());
    const left = entries.map(([key, ids]) => [key, ids.filter(runs.running)] as const);
    if (left.some(([, ids], index) => ids.length !== entries[index]![1].length)) setBehind(Object.fromEntries(left));
  });
  return {
    count: (folder: string) => behind()[projectKey(folder)]?.length ?? 0,
    note(folder: string) {
      const key = projectKey(folder);
      const working = runs.ids().filter((id) => runs.running(id) && projectKey(runs.get(id)!.folder) === key);
      setBehind((all) => ({ ...all, [key]: working }));
    },
  };
});
