import { createSignal } from "solid-js";

/** What is being added to the skills: a new one, or one from a link or a file. */
export type Adding = { kind: "new" } | { kind: "link"; dropped?: string[] };

const [get, set] = createSignal<Adding | null>(null);

export const adding = { get, set, close: () => set(null) };
