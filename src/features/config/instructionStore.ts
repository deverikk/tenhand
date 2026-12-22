import { invoke } from "@tauri-apps/api/core";
import { createEffect, createMemo, createRoot, createSignal, on } from "solid-js";
import { currentProject } from "../session";
import { instructionGroups, placesToLook, type InstructionFile } from "./instructions";

export const instructionStore = createRoot(() => {
  const [lookFrom, setLookFrom] = createSignal(currentProject.folder());
  const [files, setFiles] = createSignal<InstructionFile[] | null>(null);
  const [places, setPlaces] = createSignal<string[]>([]);
  const [selected, setSelected] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  const refresh = async () => {
    const folder = lookFrom();
    try {
      const found = await invoke<InstructionFile[]>("list_instructions", { folder: folder || null });
      if (folder !== lookFrom()) return;
      setFiles(found);
      if (folder === currentProject.folder()) setPlaces(placesToLook(found));
      setError(null);
    } catch (reason) {
      if (folder === lookFrom()) setError(String(reason));
    }
  };

  createEffect(on(currentProject.folder, setLookFrom, { defer: true }));

  const groups = createMemo(() => instructionGroups(files() ?? [], lookFrom()));
  const current = createMemo(() => {
    const all = files() ?? [];
    return all.find(({ path }) => path === selected()) ?? groups()[0]?.rows[0]?.file ?? null;
  });

  return { lookFrom, setLookFrom, files, groups, places, current, select: setSelected, error, refresh };
});
