import { invoke } from "@tauri-apps/api/core";
import { createEffect, createMemo, createRoot, createSignal, on } from "solid-js";
import { isWithin } from "../session/paths";
import { configProject } from "./configProject";
import { drafts } from "./drafts";
import {
  countTokens,
  instructionGroups,
  newInstructions,
  placesToLook,
  readPart,
  type InstructionFile,
} from "./instructions";
import { change, createNews } from "./news";
import { sameData } from "./pageHelpers";

export type Saved = { kind: "done" } | { kind: "changed"; text: string };

export const instructionStore = createRoot(() => {
  const [lookFrom, setLookFrom] = createSignal(configProject.folder());
  const [files, setFiles] = createSignal<InstructionFile[] | null>(null, sameData);
  const [places, setPlaces] = createSignal<string[]>([]);
  const [selected, setSelected] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const news = createNews();
  const [home, setHome] = createSignal("");
  void invoke<string>("config_home")
    .then(setHome)
    .catch((reason) => console.error("[config] could not find Claude's folder", reason));

  const refresh = async () => {
    const folder = lookFrom();
    try {
      const found = await invoke<InstructionFile[]>("list_instructions", { folder: folder || null });
      if (folder !== lookFrom()) return;
      news.see(
        folder,
        found.map(({ path, text }) => [path, text]),
      );
      setFiles(found);
      if (folder === configProject.folder()) setPlaces(placesToLook(found));
      setError(null);
    } catch (reason) {
      if (folder === lookFrom()) setError(String(reason));
    }
  };

  createEffect(on(configProject.folder, setLookFrom, { defer: true }));

  const listed = createMemo(() => {
    const onDisk = files() ?? [];
    const begun = Object.entries(drafts.all())
      .filter(([path, { before }]) => before === null && !onDisk.some((file) => file.path === path))
      .map(([path]) => newInstructions(path, home(), lookFrom()))
      .filter((file) => file !== null)
      .filter(({ kind, folder }) => kind === "yours" || isWithin(folder, lookFrom()));
    return [...onDisk, ...begun];
  });
  const groups = createMemo(() =>
    instructionGroups(listed(), lookFrom(), (file) =>
      countTokens(readPart({ ...file, text: drafts.get(file.path)?.text ?? file.text })),
    ),
  );
  const current = createMemo(
    () => listed().find(({ path }) => path === selected()) ?? groups()[0]?.rows[0]?.file ?? null,
  );

  return {
    lookFrom,
    setLookFrom,
    files: listed,
    loaded: () => files() !== null,
    groups,
    places,
    home,
    current,
    select(path: string) {
      news.looked(current()?.path);
      setSelected(path);
    },
    note: (path: string) => news.note(path, current()?.path === path),
    error,
    refresh,
    exists: (path: string) => files()?.some((file) => file.path === path) ?? false,
    async save(path: string): Promise<void> {
      const draft = drafts.get(path);
      if (!draft) return;
      const saved = await change<Saved>("save_config_file", { path, ...draft });
      // What was typed during the save stays a draft on top of it.
      if (saved.kind === "done") {
        const now = drafts.get(path);
        if (now?.text === draft.text) drafts.drop(path);
        else drafts.rebase(path, draft.text);
      }
      await refresh();
    },
    async remove(path: string) {
      await change("recycle_config", { path });
      drafts.drop(path);
      await refresh();
    },
  };
});
