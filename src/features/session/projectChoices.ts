import { createEffect, createSignal } from "solid-js";
import type { Follow } from "./SessionOptions";
import { projectSettings, type ProjectDefaults } from "./projectSettings";

type Choice = Exclude<keyof ProjectDefaults, "startFolder">;

/** Keeps the choices of a session that hasn't started the same as its project's, except those made by hand. */
export function followProject(
  folder: () => string,
  open: () => boolean,
  set: { [Key in Choice]?: (value: ProjectDefaults[Key]) => void },
) {
  const [byHand, setByHand] = createSignal<ReadonlySet<Choice>>(new Set());
  const follows = (choice: Choice) => !byHand().has(choice);
  const apply = <Key extends Choice>(choice: Key, defaults: ProjectDefaults) => {
    if (follows(choice)) set[choice]?.(defaults[choice]);
  };
  createEffect(() => {
    if (!open()) return;
    const defaults = projectSettings.of(folder());
    apply("model", defaults);
    apply("effort", defaults);
    apply("permissionMode", defaults);
    apply("place", defaults);
    apply("outputStyle", defaults);
  });
  return {
    follows,
    defaults: () => projectSettings.of(folder()),
    chose: (choice: Choice) => void setByHand((all) => new Set(all).add(choice)),
    follow: (choice: Choice) => void setByHand((all) => new Set([...all].filter((other) => other !== choice))),
  };
}

/** The "Same as the project" rows of the model and effort menu. */
export const followOptions = (project: ReturnType<typeof followProject>, name: string): Follow => ({
  project: name,
  model: { on: project.follows("model"), value: project.defaults().model, onPick: () => project.follow("model") },
  effort: { on: project.follows("effort"), value: project.defaults().effort, onPick: () => project.follow("effort") },
});
