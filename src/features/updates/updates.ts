export type UpdateStatus =
  | { state: "idle" | "checking" | "latest" }
  | { state: "downloading" | "ready"; version: string }
  | { state: "failed"; message: string };

export interface UpdateRowText {
  note: string;
  button: string;
  busy?: boolean;
  restarts?: boolean;
}

const HOW = "Updates download in the background and install when you restart from here";

export function updateRow(status: UpdateStatus): UpdateRowText {
  switch (status.state) {
    case "idle":
      return { note: HOW, button: "Check for updates" };
    case "checking":
      return { note: HOW, button: "Checking…", busy: true };
    case "latest":
      return { note: "You have the newest version", button: "Check for updates" };
    case "downloading":
      return { note: `Getting ${status.version}. You can keep working.`, button: "Downloading…", busy: true };
    case "ready":
      return { note: `${status.version} is ready to install`, button: "Restart to update", restarts: true };
    case "failed":
      return { note: status.message, button: "Try again" };
  }
}

export const restartQuestion = (working: number) => ({
  title: working === 1 ? "1 agent is still working" : `${working} agents are still working`,
  body:
    working === 1
      ? "Restarting to update stops it. The changes it made so far are kept."
      : "Restarting to update stops them. The changes they made so far are kept.",
  action: "Stop agents and restart",
  danger: true,
});
