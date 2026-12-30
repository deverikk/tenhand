import { invoke } from "@tauri-apps/api/core";
import { siteName } from "../../../sidecar/src/sites.ts";
import type { PermissionMode, PreviewAsk, PreviewGrant } from "../session/protocol";
import { isLocal } from "./address";

export { siteName };

/** Stops a step until the user has allowed what it needs. */
export class Asks extends Error {
  readonly ask: PreviewAsk;
  constructor(ask: PreviewAsk) {
    super(`The user has to allow this on ${siteName(ask.origin)} first.`);
    this.ask = ask;
  }
}

/** Whether a step on a website may go ahead, as the session's permission mode has it. */
export function stepAllowed(mode: PermissionMode, granted: PreviewGrant[], step: PreviewAsk): "yes" | "no" | "ask" {
  if (granted.some(({ kind, origin, what }) => kind === step.kind && origin === step.origin && what === step.what)) {
    return step.kind === "act" && mode === "plan" ? "no" : "yes";
  }
  if (step.kind !== "act") return "ask";
  if (mode === "plan") return "no";
  return mode === "auto" ? "yes" : "ask";
}

const forSession = new Map<string, Set<string>>();

/** The websites Claude may use in previews. Asked for each time, so one taken back counts at once. */
export const sites = {
  async allowed(sessionId: string, folder: string | null, origin: string): Promise<boolean> {
    if (isLocal(origin) || forSession.get(sessionId)?.has(origin)) return true;
    return !!folder && (await sites.ofProject(folder)).includes(origin);
  },
  async allow(sessionId: string, folder: string | null, { origin, project }: PreviewGrant) {
    if (project && folder) return invoke<void>("allow_preview_site", { folder, origin });
    forSession.set(sessionId, new Set(forSession.get(sessionId)).add(origin));
  },
  ofProject: (folder: string) => invoke<string[]>("preview_sites", { folder }),
  forget: (folder: string, origin: string) => invoke<void>("forget_preview_site", { folder, origin }),
};
