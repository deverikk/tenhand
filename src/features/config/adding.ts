import { createSignal } from "solid-js";
import type { Pasted } from "./connectors";
import type { Kind } from "./importing";

/** What is being added: a new skill, something from a link or a file, or a connector that was found in one. */
export type Adding =
  | { kind: "new" }
  /** `want` is what a text goes by when nothing else tells. */
  | { kind: "link"; want: Kind; dropped?: string[] }
  | { kind: "connector"; pasted: Pasted };

const [get, set] = createSignal<Adding | null>(null);

export const adding = { get, set, close: () => set(null) };

/** What was just added from a link or a file, by the key its page has for it. */
export const [justAdded, setJustAdded] = createSignal<{ key: string; body: string } | null>(null);
