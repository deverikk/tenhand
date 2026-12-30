import { invoke } from "@tauri-apps/api/core";
import { createEffect, createMemo, createRoot, createSignal, on } from "solid-js";
import { events } from "../../core";
import { projectFor } from "../session";
import { configProject } from "./configProject";
import { drafts } from "./drafts";
import { instructionStore, type Saved } from "./instructionStore";
import { change, createNews } from "./news";
import { sameData } from "./pageHelpers";
import { freeName, newName, newSkill, setValue, skillGroups, skillPath, type Skill } from "./skills";

export const skillStore = createRoot(() => {
  const [onDisk, setOnDisk] = createSignal<Skill[] | null>(null, sameData);
  const [selected, setSelected] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const folder = configProject.folder;
  const news = createNews();

  const refresh = async () => {
    const asked = folder();
    try {
      const found = await invoke<Skill[]>("list_skills", { folder: asked || null });
      if (asked !== folder()) return;
      news.see(
        asked,
        found.map(({ path, text, files }) => [path, JSON.stringify([text, files])]),
      );
      setOnDisk(found);
      setError(null);
    } catch (reason) {
      if (asked === folder()) setError(String(reason));
    }
  };
  createEffect(on(folder, () => void refresh()));

  const listed = createMemo(() => {
    const found = onDisk() ?? [];
    const begun = Object.entries(drafts.all())
      .filter(([path, { before }]) => before === null && !found.some((skill) => skill.path === path))
      .map(([path]) => newSkill(path, "", instructionStore.home(), folder()))
      .filter((skill) => skill !== null);
    return [...begun, ...found];
  });
  const groups = createMemo(() => skillGroups(listed(), projectFor(folder()).name));
  const current = createMemo(() => listed().find(({ path }) => path === selected()) ?? groups()[0]?.skills[0] ?? null);
  const setListing = async (name: string, listing: string | null) => {
    await change("set_skill_listing", { folder: folder() || null, name, listing });
    await refresh();
  };

  const [fresh, setFresh] = createSignal<{ path: string; files: number; everywhere: boolean } | null>(null);

  return {
    /** The skill that was just added from a link, until you go on. */
    fresh,
    clearFresh: () => setFresh(null),
    async added(path: string, files: number, everywhere: boolean) {
      await refresh();
      setSelected(path);
      setFresh({ path, files, everywhere });
    },
    listed,
    groups,
    current,
    loaded: () => onDisk() !== null,
    select(path: string) {
      news.looked(current()?.path);
      if (path !== fresh()?.path) setFresh(null);
      setSelected(path);
    },
    note: (path: string) => news.note(path, current()?.path === path),
    error,
    refresh,
    setListing,
    exists: (path: string) => onDisk()?.some((skill) => skill.path === path) ?? false,
    /** Starts a skill as a draft, so nothing uses it until it's saved. */
    begin(text: string, wanted: string, everywhere: boolean) {
      const place = everywhere ? instructionStore.home() : `${folder()}\\.claude`;
      const origin = everywhere ? "yours" : "project";
      const taken = listed().filter((skill) => skill.origin === origin);
      const name = freeName(
        wanted,
        taken.map((skill) => skill.name),
      );
      const path = skillPath(place, name);
      drafts.write(path, setValue(text, "name", name), null);
      setSelected(path);
    },
    async save(path: string): Promise<void> {
      const draft = drafts.get(path);
      const skill = listed().find((one) => one.path === path);
      if (!draft || !skill) return;
      const name = skill.command ? null : newName(draft.text, draft.before, skill.name);
      const saved = await change<Saved & { path: string }>("save_skill", { path, ...draft, name });
      if (saved.kind === "done") {
        const now = drafts.get(path);
        drafts.drop(path);
        if (now && now.text !== draft.text) drafts.write(saved.path, now.text, draft.text);
        if (selected() === path || current()?.path === path) setSelected(saved.path);
        if (name && name !== skill.name && skill.listing !== "on") {
          await setListing(name, skill.listing);
          await setListing(skill.name, null);
        }
      }
      await refresh();
    },
    async remove(skill: Skill) {
      await change("recycle_config", { path: skill.command ? skill.path : skill.path.replace(/[\\/][^\\/]*$/, "") });
      drafts.drop(skill.path);
      await refresh();
    },
  };
});

export function draftFile(kind: "skill" | "agent", folder: string, need: string): Promise<string> {
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const sub = events.on("sidecar.event", ({ payload: event }) => {
      if (event.type === "skill.drafted" && event.payload.requestId === requestId) {
        sub.dispose();
        if (event.payload.text) resolve(event.payload.text);
        else reject(new Error(event.payload.error ?? "Claude couldn't draft it."));
      } else if (event.type === "sidecar.exited") {
        sub.dispose();
        reject(new Error("The connection to Claude Code was lost."));
      }
    });
    invoke("draft_skill", { folder: folder || null, kind, need, requestId }).catch((error) => {
      sub.dispose();
      reject(error);
    });
  });
}
