export const SETUP_SCRIPT = ".tenhand/setup.ps1";
const MAX_LOG_LINES = 2000;

export interface WorktreeSetup {
  branch: string;
  startedAt: number;
  copied: string[] | null;
  port: { number: number | null; busy: number[]; error: string | null } | null;
  script: string | null;
  scriptStartedAt: number | null;
  status: "running" | "failed" | "ready" | "skipped";
  code: number | null;
  error: string | null;
  log: string[];
  endedAt: number | null;
}

export type SetupChoice = "retry" | "start";

export function scriptLabel(script: string): string {
  const lines = script
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  return lines.length === 1 ? lines[0] : "Setup script";
}

export function copiedText(names: string[]): string {
  const list = names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `Copied ${list}`;
}

export function busyText(busy: number[]): string {
  if (!busy.length) return "";
  const list = busy.length < 2 ? `${busy[0]} was` : `${busy.slice(0, -1).join(", ")} and ${busy.at(-1)} were`;
  return `${list} busy`;
}

export function seconds(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return total < 60 ? `${total} s` : `${Math.floor(total / 60)} min ${total % 60} s`;
}

export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function failureText(setup: WorktreeSetup): string {
  if (setup.error) return `Couldn't run ${SETUP_SCRIPT}: ${setup.error}`;
  const took = seconds((setup.endedAt ?? 0) - (setup.scriptStartedAt ?? setup.startedAt));
  return `${setup.script ?? "Setup script"} stopped with exit code ${setup.code} after ${took}.`;
}

export function appendLog(log: string[], line: string): string[] {
  const next = [...log, line];
  return next.length > MAX_LOG_LINES ? next.slice(-MAX_LOG_LINES) : next;
}
