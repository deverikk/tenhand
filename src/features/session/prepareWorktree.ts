import { Channel } from "@tauri-apps/api/core";
import { executeCommand } from "../../core";
import type { AllocatedPort } from "./feature";
import { runs } from "./runs";
import { appendLog, scriptLabel, type SetupChoice, type WorktreeSetup } from "./setup";
import type { Worktree } from "./worktrees";

const waiting = new Map<string, (choice: SetupChoice) => void>();

export const answerSetup = (sessionId: string, choice: SetupChoice) => waiting.get(sessionId)?.(choice);

export async function prepareWorktree(
  sessionId: string,
  repo: string,
  made: Worktree,
  save: (port: number | null) => Promise<unknown>,
  options: { runScript: boolean } = { runScript: true },
): Promise<number | null> {
  const edit = (change: (setup: WorktreeSetup) => void) => runs.editSetup(sessionId, change);
  const script = options.runScript
    ? await executeCommand<string | null>("project.readSetupScript", { repo }).catch(() => null)
    : null;
  runs.startSetup(sessionId, {
    branch: made.branch,
    startedAt: Date.now(),
    copied: null,
    port: null,
    script: script === null ? null : scriptLabel(script),
    scriptStartedAt: null,
    status: "running",
    code: null,
    error: null,
    log: [],
    endedAt: null,
  });

  const copied = await executeCommand<string[]>("project.copyEnvFiles", { repo, worktree: made.path }).catch(
    (error) => {
      edit((setup) => (setup.log = appendLog(setup.log, String(error))));
      return [];
    },
  );
  edit((setup) => (setup.copied = copied));

  const port = await executeCommand<AllocatedPort>("project.allocatePort").then(
    (allocated) => ({ number: allocated.port, busy: allocated.busy, error: null }),
    (error) => ({ number: null, busy: [], error: String(error) }),
  );
  edit((setup) => (setup.port = port));
  await save(port.number).catch((error) => edit((setup) => (setup.log = appendLog(setup.log, String(error)))));

  while (script !== null) {
    edit((setup) => {
      Object.assign(setup, { status: "running", scriptStartedAt: Date.now(), code: null, error: null, log: [] });
    });
    const output = new Channel<string>();
    output.onmessage = (line) => edit((setup) => (setup.log = appendLog(setup.log, line)));
    let code: number | null = null;
    let error: string | null = null;
    try {
      code = await executeCommand<number>("project.runSetup", {
        repo,
        worktree: made.path,
        port: port.number,
        onOutput: output,
      });
    } catch (reason) {
      error = String(reason);
    }
    edit((setup) => Object.assign(setup, { code, error, endedAt: Date.now() }));
    if (code === 0) break;

    edit((setup) => (setup.status = "failed"));
    const choice = await new Promise<SetupChoice>((resolve) => waiting.set(sessionId, resolve));
    waiting.delete(sessionId);
    if (choice === "start") {
      edit((setup) => (setup.status = "skipped"));
      return port.number;
    }
  }
  edit((setup) => Object.assign(setup, { status: "ready", endedAt: Date.now() }));
  return port.number;
}
