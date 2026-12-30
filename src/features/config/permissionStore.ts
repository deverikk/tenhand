import { invoke } from "@tauri-apps/api/core";
import { createEffect, createMemo, createRoot, createSignal, on } from "solid-js";
import { currentProject, projectFor } from "../session";
import { configProject } from "./configProject";
import { hookPlaces } from "./hooks";
import { instructionStore } from "./instructionStore";
import { sameData } from "./pageHelpers";
import type { Entry, ExtraFolder, Rule } from "./permissions";
import type { Approved } from "./suggestRules";

interface Found {
  rules: Rule[];
  folders: ExtraFolder[];
  trusted: boolean;
  broken: { file: string; line: number }[];
}

export const permissionStore = createRoot(() => {
  const [found, setFound] = createSignal<Found | null>(null, sameData);
  const [error, setError] = createSignal<string | null>(null);
  const folder = configProject.folder;

  const refresh = async () => {
    const asked = folder();
    try {
      const answer = await invoke<Found>("list_permissions", { folder: asked || null });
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
      void refresh();
    }),
  );
  const places = createMemo(() =>
    hookPlaces(instructionStore.home(), folder(), projectFor(folder()).name).map((place) => ({
      ...place,
      note: place.origin === "project" && !place.private ? "Everyone who has the project" : place.note,
    })),
  );
  const bare = ({ file, kind, rule }: Entry): Entry => ({ file, kind, rule });

  return {
    rules: () => found()?.rules ?? [],
    folders: () => found()?.folders ?? [],
    trusted: () => found()?.trusted ?? true,
    broken: () => found()?.broken ?? [],
    loaded: () => found() !== null,
    places,
    error,
    refresh,
    /** The commands you allowed by hand in this project, newest first. */
    approved: async () => {
      const project = currentProject.folder();
      return project ? invoke<Approved[]>("approved_commands", { folder: project }) : [];
    },
    async change(before: Entry[], after: Entry[]) {
      await invoke("change_permissions", {
        folder: folder() || null,
        before: before.map(bare),
        after: after.map(bare),
      });
      await refresh();
    },
  };
});
