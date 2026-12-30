import { invoke } from "@tauri-apps/api/core";
import { typedLine } from "../../../sidecar/src/typedLine.ts";
import { activePage, executeCommand, workspace } from "../../core";
import type { SessionPlace } from "../session/feature";
import { busy } from "./busy";
import { atPrompt, beforeCursor } from "./prompt";
import { filledIn } from "./readable";
import { isWsl } from "./shells";
import { terminalTabs } from "./tabStore";
import { dropTab, openRun, tabIsOpen, type SessionTerminal } from "./terminals";

const LOOK_EVERY = 250;
const STILL_FOR = 3;
const PROMPT_WAIT = 40_000;

const FULL = "Eight terminals are open in this session. The user has to close one first.";
const NO_PROMPT = "The shell didn't show a prompt, so nothing was typed in. Tell the user the command instead.";

/** Waits until the shell stands still at its prompt. False when it doesn't, or when the user types there first. */
async function untilPrompt(terminal: SessionTerminal, shell: string) {
  let before = "";
  let still = 0;
  for (const start = Date.now(); Date.now() - start < PROMPT_WAIT;) {
    await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY));
    if (terminal.state().kind !== "running" || terminal.used()) return false;
    const line = beforeCursor(terminal.term);
    const now = `${terminal.term.buffer.active.baseY + terminal.term.buffer.active.cursorY} ${line}`;
    still = now === before && line !== null && atPrompt(line) ? still + 1 : 0;
    before = now;
    if (still < STILL_FOR) continue;
    // wsl.exe always has a helper process.
    if (isWsl(shell) || !(await busy.check(terminal.id))) return !terminal.used();
  }
  return false;
}

/** Shows it when the terminal isn't open, but never over a page or away from the tab you are in. */
async function bringUp({ sessionId, id }: SessionTerminal) {
  const viewing = await executeCommand<string | null>("session.viewing");
  if (viewing !== sessionId || activePage.get() !== null || workspace.isOnScreen("terminal")) return;
  const typing = document.activeElement;
  terminalTabs.show(sessionId, id);
  workspace.open("terminal");
  requestAnimationFrame(() => {
    if (typing instanceof HTMLElement && document.activeElement !== typing) typing.focus();
  });
}

/** Opens a new tab with a line typed in. Only the user runs it. */
export async function suggestLine(place: SessionPlace, name: string, command: string) {
  const checked = typedLine(command);
  if ("problem" in checked) return { error: checked.problem };
  const terminal = openRun(place, name, null, true);
  if (!terminal) return { error: FULL };
  const { id, sessionId } = terminal;
  const shell = terminalTabs.of(sessionId).tabs.find((tab) => tab.id === id)?.shell ?? "";
  // Shown before its shell starts, as one that is resized later scrambles a long line.
  await bringUp(terminal).catch((error) => console.error("[terminal] could not show the tab", error));
  await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY));
  terminal.begin(true);
  if (!(await untilPrompt(terminal, shell)) || !tabIsOpen(sessionId, id)) {
    if (tabIsOpen(sessionId, id) && !terminal.used()) dropTab(sessionId, id);
    return { error: NO_PROMPT };
  }
  // Typed, not pasted: a paste needs escape codes, which a shell that doesn't know them would act on.
  filledIn.add(id);
  await invoke("write_terminal", { id, data: checked.line });
  return { text: `The command is typed in, in the new tab “${name}”. It runs only when the user presses Enter there.` };
}
