import { createSignal } from "solid-js";

export type ConfigView = "instructions" | "skills" | "agents" | "hooks";

const [get, set] = createSignal<ConfigView>("instructions");

export const configView = { get, set };
