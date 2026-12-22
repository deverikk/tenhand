import { createSignal } from "solid-js";

export type ConfigView = "instructions" | "skills";

const [get, set] = createSignal<ConfigView>("instructions");

export const configView = { get, set };
