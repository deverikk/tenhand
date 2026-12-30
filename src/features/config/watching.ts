import { Channel, invoke } from "@tauri-apps/api/core";
import { createEffect, onCleanup } from "solid-js";
import { isWithin } from "../session/paths";
import { configProject } from "./configProject";
import { agentStore } from "./agentStore";
import { connectorStore } from "./connectorStore";
import { hookStore } from "./hookStore";
import { instructionStore } from "./instructionStore";
import { setNow, setWatching } from "./news";
import { permissionStore } from "./permissionStore";
import { pluginStore } from "./pluginStore";
import { skillStore } from "./skillStore";

export type Change = "text" | "state" | "setup";

const connectors = { refresh: connectorStore.changedOnDisk };
const READERS: Record<Change, { refresh(): Promise<void> }[]> = {
  text: [instructionStore],
  state: [connectors, permissionStore],
  setup: [instructionStore, skillStore, agentStore, hookStore, connectors, permissionStore, pluginStore],
};

/** Runs one round at a time, and one more for what came in meanwhile. */
export function oneAtATime<T>(work: (items: Set<T>) => Promise<unknown>) {
  let waiting = new Set<T>();
  let running = false;
  return async (items: Iterable<T>) => {
    for (const item of items) waiting.add(item);
    if (running) return;
    running = true;
    try {
      while (waiting.size) {
        const round = waiting;
        waiting = new Set();
        await work(round);
      }
    } finally {
      running = false;
    }
  };
}

const read = oneAtATime<Change>((changes) => {
  const stores = new Set([...changes].flatMap((change) => READERS[change]));
  return Promise.all([...stores].map((store) => store.refresh()));
});

let last = Promise.resolve();
const next = (work: () => Promise<void>) => {
  last = last.then(work).catch((reason) => console.error("[config] could not watch the files", reason));
};

/** Reads the files again as soon as they change, for as long as the pages are open. */
export function watchFiles() {
  createEffect(() => {
    const all = [...new Set([configProject.folder(), instructionStore.lookFrom()])].filter(Boolean);
    const folders = all.filter((folder) => !all.some((other) => other !== folder && isWithin(folder, other)));
    let over = false;
    onCleanup(() => (over = true));
    setWatching(false);
    next(async () => {
      if (over) return;
      const onChange = new Channel<Change[]>((changes) => void read(changes));
      await invoke("watch_config", { folders, onChange });
      if (over) return;
      setWatching(true);
      // Something may have changed before the watching began.
      void read(["setup"]);
    });
  });
  const clock = setInterval(() => setNow(Date.now()), 20_000);
  onCleanup(() => {
    clearInterval(clock);
    setWatching(false);
    next(() => invoke("unwatch_config"));
  });
}
