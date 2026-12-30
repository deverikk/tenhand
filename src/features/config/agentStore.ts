import { invoke } from "@tauri-apps/api/core";
import { createEffect, createMemo, createRoot, createSignal, on } from "solid-js";
import { projectFor } from "../session";
import { configProject } from "./configProject";
import { agentPath, BUILT_IN, namedAgent, newAgent, ruleName, type Agent, type AgentFile } from "./agents";
import { drafts } from "./drafts";
import { instructionStore, type Saved } from "./instructionStore";
import { change, createNews } from "./news";
import { sameData } from "./pageHelpers";
import { freeName, readValue, setValue } from "./skills";
import { folderOf } from "./updates";

export const agentStore = createRoot(() => {
  const [onDisk, setOnDisk] = createSignal<Agent[] | null>(null, sameData);
  const [off, setOff] = createSignal<string[]>([]);
  const [selected, setSelected] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const folder = configProject.folder;
  const news = createNews();

  const refresh = async () => {
    const asked = folder();
    try {
      const found = await invoke<{ agents: AgentFile[]; off: string[] }>("list_agents", { folder: asked || null });
      if (asked !== folder()) return;
      news.see(
        asked,
        found.agents.map(({ path, text }) => [path, text]),
      );
      setOnDisk(found.agents.map(namedAgent));
      setOff(found.off);
      setError(null);
    } catch (reason) {
      if (asked === folder()) setError(String(reason));
    }
  };
  createEffect(on(folder, () => void refresh()));

  const listed = createMemo(() => {
    const found = onDisk() ?? [];
    const begun = Object.entries(drafts.all())
      .filter(([path, { before }]) => before === null && !found.some((agent) => agent.path === path))
      .map(([path, { text }]) => newAgent(path, text, instructionStore.home(), folder()))
      .filter((agent) => agent !== null);
    return [...begun, ...found];
  });
  const groups = createMemo(() =>
    [
      { title: projectFor(folder()).name, agents: listed().filter(({ origin }) => origin === "project") },
      { title: "Yours", agents: listed().filter(({ origin }) => origin === "yours") },
      { title: "From plugins", agents: listed().filter(({ origin }) => origin === "plugin") },
    ].filter(({ agents }) => agents.length),
  );
  const builtIn = () => BUILT_IN.find(({ name }) => name === selected());
  const current = createMemo(() =>
    builtIn() ? null : (listed().find(({ path }) => path === selected()) ?? groups()[0]?.agents[0] ?? null),
  );
  const setOffHere = async (name: string, isOff: boolean) => {
    await change("set_agent_off", { folder: folder() || null, name, off: isOff });
    await refresh();
  };

  return {
    listed,
    groups,
    current,
    /** The built-in one that is selected, or the first when there are no others. */
    builtIn: () => builtIn() ?? (onDisk() && !listed().length ? BUILT_IN[0] : undefined),
    select(path: string) {
      news.looked(current()?.path);
      setSelected(path);
    },
    note: (path: string) => news.note(path, current()?.path === path),
    error,
    refresh,
    isOff: (name: string) => off().includes(name),
    setOff: setOffHere,
    exists: (path: string) => onDisk()?.some((agent) => agent.path === path) ?? false,
    /** Starts one as a draft, so Claude doesn't use it until it's saved. */
    begin(text: string, wanted: string, everywhere: boolean) {
      const place = everywhere ? instructionStore.home() : `${folder()}\\.claude`;
      const origin = everywhere ? "yours" : "project";
      const taken = listed().filter((agent) => agent.origin === origin);
      const name = freeName(
        wanted,
        taken.map((agent) => agent.name),
      );
      const path = agentPath(place, name);
      drafts.write(path, setValue(text, "name", name), null);
      setSelected(path);
    },
    async save(path: string): Promise<void> {
      const draft = drafts.get(path);
      const agent = listed().find((one) => one.path === path);
      if (!draft || !agent) return;
      const name = readValue(draft.text, "name") || agent.name;
      const target = draft.before === null ? `${folderOf(path)}\\${name}.md` : path;
      const saved = await change<Saved>("save_config_file", { path: target, ...draft });
      if (saved.kind === "changed" && target !== path) throw new Error(`There is a file for ${name} already.`);
      if (saved.kind === "done") {
        const now = drafts.get(path);
        drafts.drop(path);
        if (now && now.text !== draft.text) drafts.write(target, now.text, draft.text);
        if (current()?.path === path) setSelected(target);
        const before = draft.before === null ? null : readValue(draft.before, "name");
        if (before && before !== name && off().includes(before)) {
          await setOffHere(name, true);
          await setOffHere(before, false);
        }
      }
      await refresh();
    },
    async remove(agent: Agent) {
      await change("recycle_config", { path: agent.path });
      drafts.drop(agent.path);
      if (off().includes(ruleName(agent))) await setOffHere(ruleName(agent), false);
      await refresh();
    },
  };
});
