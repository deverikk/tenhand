import { invoke } from "@tauri-apps/api/core";
import { createRoot } from "solid-js";
import { createStore } from "solid-js/store";
import { storedSettings } from "../../core";
import { tookOver, writtenBy } from "./backupModel";
import { mirrored } from "./mirror";
import { loadSavedModels } from "./models";
import type { SDKMessage, SessionOptions } from "./protocol";
import { runs } from "./runs";
import { styleSettings } from "./outputStyles";
import { hasOptions, NO_OPTIONS, parseSpendingSettings, reached } from "./spending";

export const spendingSettings = storedSettings("tenhand.spending", parseSpendingSettings);

/** What each session may use and spend, besides its model, effort and mode. */
const settingsOf = createRoot(() => {
  const [all, setAll] = createStore<Record<string, SessionOptions>>({});
  const of = (id: string): SessionOptions => all[id] ?? NO_OPTIONS;
  const put = (id: string, options: SessionOptions) => setAll(id, { ...options, folders: [...options.folders] });
  const save = (id: string) => invoke("save_session_options", { sessionId: id, options: { ...of(id) } });

  return {
    of,
    load: put,
    /** Gives a session that is about to start what new ones start with. */
    prepare(id: string) {
      if (!all[id])
        put(id, {
          ...NO_OPTIONS,
          limit: spendingSettings.value().newLimit,
          outputStyle: styleSettings.value().style,
        });
    },
    /** Keeps them for a session that starts now. */
    async begin(id: string, projectStyle: string | null = null) {
      this.prepare(id);
      if (projectStyle) put(id, { ...of(id), outputStyle: projectStyle });
      if (hasOptions(of(id))) await save(id);
    },
    /** `started` is false while there is no session yet to keep them for. */
    async change(id: string, changes: Partial<SessionOptions>, started = true) {
      const before = of(id);
      this.load(id, { ...before, ...changes });
      if (!started) return;
      try {
        await save(id);
      } catch (error) {
        this.load(id, before);
        throw error;
      }
    },
    atLimit: (id: string) => reached(of(id).limit, runs.get(id)?.spent ?? 0),
  };
});

export const sessionSettings = mirrored("settings", settingsOf, ["load"]);

/** Notes in the chat that the backup model writes from here, as Claude Code doesn't say it. */
export function noteBackup(sessionId: string, message: SDKMessage) {
  const { fallbackModel } = sessionSettings.of(sessionId);
  const own = runs.get(sessionId)?.model;
  const by = fallbackModel && own && writtenBy(message);
  if (!by) return;
  const models = loadSavedModels();
  const exact = (value: string) => models.find((model) => model.value === value)?.resolvedModel ?? value;
  if (tookOver(by, exact(own), exact(fallbackModel))) runs.noteBackup(sessionId, exact(own), by);
}
