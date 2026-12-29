import { createSignal, onCleanup } from "solid-js";
import { events, executeCommand } from "../../core";
import { claudeAccounts } from "../accounts/store";
import { keepDefaultEfforts, loadSavedModels } from "./models";

/** The models to choose from: the ones known from last time, then the ones Claude Code lists now. */
export function createModelList() {
  const [models, setModels] = createSignal(loadSavedModels());
  const sub = events.on("sidecar.event", ({ payload: event }) => {
    if (event.type !== "models.listed" || event.payload.account !== claudeAccounts.inUse()) return;
    setModels((known) => keepDefaultEfforts(known, event.payload.models));
  });
  void executeCommand("session.listModels").catch(() => {});
  onCleanup(() => sub.dispose());
  return models;
}
