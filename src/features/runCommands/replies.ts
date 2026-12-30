import { lineText, type ListedCommand } from "./commandText";
import type { HeldPort, Phase } from "./runs";

export interface RunState {
  phase: Phase;
  address: string | null;
}

/** One line for each saved command, for Claude to pick from. */
export function listText(commands: ListedCommand[], stateOf: (name: string) => RunState | null): string {
  if (!commands.length) return "No commands are saved for this project. The user can add them in Project settings.";
  return commands
    .map((command) => {
      const run = stateOf(command.name);
      const state = run ? run.phase + (run.address ? ` at ${run.address}` : "") : "not started";
      const allowed = command.allowed ? "" : ". The user hasn't allowed it yet, so starting it asks them";
      return `- ${command.name}: ${state}. Runs: ${lineText(command)}${allowed}`;
    })
    .join("\n");
}

/** Who holds the port, and which one is free. */
export function portText({ port, command, free }: Pick<HeldPort, "port" | "command" | "free">, by: string | null) {
  const next = free
    ? `Port ${free} is free: start it again with that port, or ask the user.`
    : "It always uses that port, so what runs there has to stop first. Ask the user.";
  return `“${command.name}” didn't start. Port ${port} is taken by ${by ?? "another program"}. ${next}`;
}

/** What became of a command that was started, once it answers, ends or takes too long. */
export function startText(name: string, { phase, address }: RunState, output: string | null): string {
  switch (phase) {
    case "ready":
      return `“${name}” is ready at ${address}. It keeps running in its terminal tab.`;
    case "done":
      return `“${name}” finished.${output ? ` ${output}` : ""}`;
    case "failed":
      return `“${name}” stopped with an error.${output ? ` ${output}` : " Use command_output to see why."}`;
    case "starting":
      return `“${name}” runs, but its address doesn't answer yet. Look at command_output, or at command_list in a while.`;
    case "running":
      return `“${name}” is running in its terminal tab${address ? `, at ${address}` : ""}. Use command_output to see what it prints.`;
  }
}
