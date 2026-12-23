import { invoke } from "@tauri-apps/api/core";
import { createEffect, createSignal, on, onCleanup } from "solid-js";
import { activePage } from "../../core";

const [dismissed, setDismissed] = createSignal<ReadonlySet<string>>(new Set());

/** The connectors a project brings that wait for a yes, so it isn't a surprise that Claude lacks them. */
export function createHeldConnectors(folder: () => string) {
  const [names, setNames] = createSignal<string[]>([]);
  let gone = false;
  onCleanup(() => (gone = true));
  createEffect(
    on([folder, activePage.get], async ([asked]) => {
      const found = asked
        ? await invoke<{ connectors: { name: string; waiting: boolean }[] }>("list_connectors", {
            folder: asked,
          }).catch(() => null)
        : null;
      if (gone || asked !== folder()) return;
      setNames(found?.connectors.filter(({ waiting }) => waiting).map(({ name }) => name) ?? []);
    }),
  );
  const key = () => `${folder()}|${names().join()}`;
  return {
    names: () => (dismissed().has(key()) ? [] : names()),
    dismiss: () => setDismissed((keys) => new Set(keys).add(key())),
  };
}
