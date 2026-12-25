import { ALL_PROJECTS } from "./current";

const KEY = "tenhand.running.project";

/** The project Running now was last narrowed to there. */
export const runningScope = {
  get: () => localStorage.getItem(KEY) || ALL_PROJECTS,
  set: (path: string) => localStorage.setItem(KEY, path),
};
