import { invoke } from "@tauri-apps/api/core";
import { Terminal } from "@xterm/xterm";
import type { TerminalReply, TerminalRequest } from "../session/protocol";
import { readable } from "./readable";
import { asksForPassword, distinctNames, lastLines, linesRead } from "./reading";
import { terminalTabs } from "./tabStore";
import { ownOutput, tabName, wholeOutput } from "./terminals";

const KEPT = 10_000;

interface Printed {
  data: string;
  cols: number;
  rows: number;
}

/** What a terminal shows, also one that is only in another window. */
async function outputOf(id: string): Promise<string | null> {
  const own = await ownOutput(id);
  if (own !== null) return own;
  const printed = await invoke<Printed | null>("terminal_output", { id });
  if (!printed) return null;
  const { data, cols, rows } = printed;
  const term = new Terminal({ cols, rows, scrollback: KEPT });
  try {
    await new Promise<void>((done) => term.write(data, done));
    return wholeOutput(term);
  } finally {
    term.dispose();
  }
}

async function answer({ sessionId, action, terminal, lines, allowed }: TerminalRequest): Promise<TerminalReply> {
  const { tabs } = terminalTabs.of(sessionId);
  const names = distinctNames(tabs.map(tabName));
  if (!tabs.length) return { error: "The user has no terminals open in this session." };
  if (action === "list") return { text: names.map((name) => `- ${name}`).join("\n") };

  const tab = tabs[names.findIndex((name) => name.toLowerCase() === terminal?.trim().toLowerCase())];
  if (!tab) return { error: `There's no terminal called “${terminal}”. Open now: ${names.join(", ")}.` };
  const name = names[tabs.indexOf(tab)];
  const output = await outputOf(tab.id);
  if (output === null) return { error: `Nothing runs in “${name}” now.` };
  if (asksForPassword(output)) return { error: `“${name}” waits for a password, so it can't be read now.` };
  if (!allowed && !readable.has(tab.id)) return { ask: name };
  if (allowed === "session") readable.allow(tab.id);
  if (!output) return { text: `“${name}” is empty.` };
  const text = lastLines(output, lines);
  return { text: `“${name}”, ${linesRead(text.split("\n").length)}:\n\n${text}` };
}

export async function answerTerminal(request: TerminalRequest) {
  const reply = await answer(request).catch((error): TerminalReply => ({ error: String(error) }));
  await invoke("respond_terminal", { requestId: request.requestId, ...reply }).catch((error) =>
    console.error("[terminal] could not answer Claude", error),
  );
}
