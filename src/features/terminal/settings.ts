import { invoke } from "@tauri-apps/api/core";
import { createSignal } from "solid-js";
import { storedSettings } from "../../core";
import { defaultShell, parseTerminal, type Shell } from "./shells";

export const terminalSettings = storedSettings("tenhand.terminal", parseTerminal);

const [found, setFound] = createSignal<Shell[] | null>(null);

export const shells = {
  found: () => found() ?? [],
  preferred: () => defaultShell(terminalSettings.value().shell, found()),
  look: () =>
    invoke<Shell[]>("list_shells")
      .then(setFound)
      .catch((error) => console.error("[terminal] could not look for shells", error)),
};
