import type { PermissionMode, SessionMode } from "./protocol";

export interface ModeOption {
  mode: SessionMode;
  label: string;
  detail: string;
}

const SESSION_MODES: Record<SessionMode, Omit<ModeOption, "mode">> = {
  default: { label: "Ask before edits", detail: "Claude asks before it changes files or runs commands." },
  acceptEdits: { label: "Accept edits", detail: "Claude edits files without asking. Commands still ask." },
  plan: { label: "Plan mode", detail: "Claude looks around and writes a plan, changing nothing." },
  auto: {
    label: "Auto mode",
    detail: "A safety check approves routine actions and blocks risky ones. Claude rarely asks.",
  },
};

const OTHER_LABELS: Record<Exclude<PermissionMode, SessionMode>, string> = {
  bypassPermissions: "Bypass permissions",
  dontAsk: "Don't ask",
};

export const MODE_OPTIONS: ModeOption[] = Object.entries(SESSION_MODES).map(([mode, option]) => ({
  mode: mode as SessionMode,
  ...option,
}));

export const isSessionMode = (mode: unknown): mode is SessionMode =>
  typeof mode === "string" && Object.hasOwn(SESSION_MODES, mode);

export function modeLabel(mode: PermissionMode): string {
  return isSessionMode(mode) ? SESSION_MODES[mode].label : OTHER_LABELS[mode];
}
