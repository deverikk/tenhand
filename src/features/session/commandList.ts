import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { events } from "../../core";
import type { CommandOption } from "./protocol";
import type { SlashCommand } from "./slashCommands";

const SLOW_MS = 10_000;

interface Listed {
  commands?: CommandOption[];
  sources: ReadonlyMap<string, SlashCommand["source"]>;
  asking: boolean;
  failed: boolean;
}

interface FoundSkill {
  name: string;
  plugin: string | null;
  origin: "project" | "yours" | "plugin";
}

const NOTHING: Listed = { sources: new Map(), asking: false, failed: false };
const SOURCE = { project: "Project", yours: "Yours", plugin: "Plugin" } as const;

/** What can be typed after a slash, by folder. Kept, so the menu is there at once the next time. */
export const commandList = createRoot(() => {
  const [folders, setFolders] = createSignal<Record<string, Listed>>({});
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const get = (folder: string) => folders()[folder] ?? NOTHING;
  const change = (folder: string, changes: Partial<Listed>) =>
    setFolders((all) => ({ ...all, [folder]: { ...(all[folder] ?? NOTHING), ...changes } }));

  const settle = (folder: string, changes: Partial<Listed>) => {
    clearTimeout(timers.get(folder));
    timers.delete(folder);
    change(folder, { asking: false, ...changes });
  };

  events.on("sidecar.event", ({ payload: event }) => {
    if (event.type === "commands.listed") {
      const { cwd, commands } = event.payload;
      settle(cwd, commands ? { commands, failed: false } : { failed: true });
    } else if (event.type === "sidecar.exited") {
      for (const folder of [...timers.keys()]) settle(folder, { failed: true });
    }
  });

  return {
    get,
    load(folder: string) {
      if (!folder || get(folder).asking) return;
      change(folder, { asking: true, failed: false });
      timers.set(
        folder,
        setTimeout(() => settle(folder, { failed: true }), SLOW_MS),
      );
      invoke("list_commands", { cwd: folder }).catch(() => settle(folder, { failed: true }));
      void invoke<FoundSkill[]>("list_skills", { folder })
        .then((skills) =>
          change(folder, {
            sources: new Map(
              skills.map(({ name, plugin, origin }) => [plugin ? `${plugin}:${name}` : name, SOURCE[origin]]),
            ),
          }),
        )
        .catch(() => {});
    },
  };
});
