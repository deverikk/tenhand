import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";

// The webview only knows the display language, not the clock format chosen in Windows.
const [hour12, setHour12] = createRoot(() => createSignal<boolean | undefined>(undefined));

export const followSystemClock = () =>
  invoke<boolean | null>("clock_24h")
    .then((full) => full !== null && setHour12(!full))
    .catch((error) => console.error("[app] could not read the clock format", error));

/** The time of day, with 24 hours or AM and PM as Windows shows it. */
export const timeOfDay = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: hour12() });

/** When exactly, for a tooltip. */
export const fullTime = (at: number) =>
  new Date(at).toLocaleString([], {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: hour12(),
  });
