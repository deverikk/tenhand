import { invoke } from "@tauri-apps/api/core";
import { createEffect, createMemo, createRoot, createSignal, on } from "solid-js";
import { projectFor, type HooksPlace } from "../session";
import { samePath } from "../session/paths";
import { configProject } from "./configProject";
import { drafts } from "./drafts";
import { hookGroups, hookKey, hookPlaces, isHookKey, newHookKey, readEntry, startHook, textOf } from "./hooks";
import type { FoundHook, HeldHooks, Hook, HookStart } from "./hooks";
import { instructionStore } from "./instructionStore";
import { change, createNews } from "./news";
import { sameData } from "./pageHelpers";

export const hookStore = createRoot(() => {
  const [onDisk, setOnDisk] = createSignal<Hook[] | null>(null, sameData);
  const [allOff, setAllOff] = createSignal(false);
  const [broken, setBroken] = createSignal<{ file: string; line: number }[]>([]);
  const [selected, setSelected] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [held, setHeld] = createSignal<HeldHooks>({ asked: [], refused: 0 }, sameData);
  const folder = configProject.folder;
  const news = createNews();
  const places = () => hookPlaces(instructionStore.home(), folder(), projectFor(folder()).name);

  /** A session's own copy of the project can bring other hooks than the project's folder. */
  const [copy, setCopy] = createSignal<HooksPlace | null>(null);
  const heldFolder = () => copy()?.folder ?? folder();
  const readHeld = async () => {
    const asked = heldFolder();
    const onlyWorksThere = copy()?.onlyWorksThere ?? false;
    const found = asked
      ? await invoke<HeldHooks>("project_hooks", { folder: asked, onlyWorksThere })
      : { asked: [], refused: 0 };
    if (asked === heldFolder()) setHeld(found);
  };
  const refresh = async () => {
    const asked = folder();
    try {
      await readHeld();
      const found = await invoke<{ hooks: FoundHook[]; off: boolean; broken: { file: string; line: number }[] }>(
        "list_hooks",
        { folder: asked || null },
      );
      if (asked !== folder()) return;
      const seen = new Set<string>();
      const hooks = found.hooks.map((hook) => ({ ...hook, key: hookKey(hook.entry) }));
      news.see(
        asked,
        hooks.map(({ key }) => [key, ""]),
      );
      setOnDisk(hooks.filter(({ key }) => !seen.has(key) && seen.add(key)));
      setAllOff(found.off);
      setBroken(found.broken);
      setError(null);
    } catch (reason) {
      if (asked === folder()) setError(String(reason));
    }
  };
  createEffect(
    on(folder, () => {
      setCopy(null);
      void refresh();
    }),
  );

  const exists = (key: string) => onDisk()?.some((hook) => hook.key === key) ?? false;
  /** Also those whose hook is gone from its file, so nothing you wrote is lost. */
  const begun = () =>
    Object.entries(drafts.all()).flatMap(([key, { text }]): Hook[] => {
      const entry = isHookKey(key) && onDisk() && !exists(key) ? readEntry(text) : null;
      const place = entry && places().find(({ file }) => samePath(file, entry.file));
      return entry && place ? [{ key, entry, origin: place.origin, private: place.private, plugin: null }] : [];
    });
  const listed = createMemo(() => [...begun(), ...(onDisk() ?? [])]);
  const groups = createMemo(() => hookGroups(listed()));
  const current = createMemo(() => listed().find(({ key }) => key === selected()) ?? groups()[0]?.hooks[0] ?? null);
  const swap = async (before: Hook["entry"] | null, after: Hook["entry"] | null) => {
    await change("save_hook", { folder: folder() || null, before, after });
  };

  return {
    listed,
    groups,
    current,
    places,
    allOff,
    broken,
    held,
    async answer(run: boolean) {
      await invoke("answer_project_hooks", { folder: heldFolder(), keys: held().asked.map(({ key }) => key), run });
      await readHeld();
    },
    async askAgain() {
      await invoke("ask_project_hooks_again", { folder: heldFolder() });
      await readHeld();
    },
    lookIn(place: HooksPlace | null) {
      setCopy(place);
      void refresh();
    },
    select(key: string) {
      news.looked(current()?.key);
      setSelected(key);
    },
    note: (key: string) => news.note(key, current()?.key === key),
    error,
    refresh,
    exists,
    begin(start?: HookStart) {
      const key = newHookKey();
      drafts.write(key, textOf(startHook(places()[0].file, start)), null);
      setSelected(key);
    },
    async save(key: string): Promise<void> {
      const draft = drafts.get(key);
      const after = draft && readEntry(draft.text);
      if (!after) return;
      const before = listed().find((hook) => hook.key === key);
      await swap(exists(key) && before ? before.entry : null, after);
      drafts.drop(key);
      if (current()?.key === key || selected() === key) setSelected(hookKey(after));
      await refresh();
    },
    async add(entry: Hook["entry"]) {
      await swap(null, entry);
      await refresh();
    },
    async remove(hook: Hook) {
      await swap(hook.entry, null);
      drafts.drop(hook.key);
      await refresh();
    },
    async setAllOff(off: boolean) {
      await change("set_hooks_off", { folder: folder() || null, off });
      await refresh();
    },
  };
});
