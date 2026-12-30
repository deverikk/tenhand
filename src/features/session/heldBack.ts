import { invoke } from "@tauri-apps/api/core";
import { createEffect, createSignal, on, onCleanup } from "solid-js";
import { activePage } from "../../core";

const [dismissed, setDismissed] = createSignal<ReadonlySet<string>>(new Set());

/** What a project brings that waits for a yes, so it isn't a surprise that Claude lacks it. */
function createHeld(kind: string, folder: () => string, read: (folder: string) => Promise<string[]>) {
  const [names, setNames] = createSignal<string[]>([]);
  let gone = false;
  onCleanup(() => (gone = true));
  createEffect(
    on([folder, activePage.get], async ([asked]) => {
      const found = asked ? await read(asked).catch(() => []) : [];
      if (!gone && asked === folder()) setNames(found);
    }),
  );
  const key = () => `${kind}|${folder()}|${names().join()}`;
  return {
    names: () => (dismissed().has(key()) ? [] : names()),
    dismiss: () => setDismissed((keys) => new Set(keys).add(key())),
  };
}

export const createHeldConnectors = (folder: () => string) =>
  createHeld("connectors", folder, async (asked) => {
    const found = await invoke<{ connectors: { name: string; waiting: boolean }[] }>("list_connectors", {
      folder: asked,
    });
    return found.connectors.filter(({ waiting }) => waiting).map(({ name }) => name);
  });

export interface HooksPlace {
  folder: string;
  /** Claude starts elsewhere, so only the hooks of its skills and subagents can run. */
  onlyWorksThere?: boolean;
}

export const createHeldHooks = (folder: () => string, onlyWorksThere = false) =>
  createHeld("hooks", folder, async (asked) => {
    const found = await invoke<{ asked: { key: string }[] }>("project_hooks", { folder: asked, onlyWorksThere });
    return found.asked.map(({ key }) => key);
  });
