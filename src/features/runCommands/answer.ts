import { invoke } from "@tauri-apps/api/core";
import { executeCommand } from "../../core";
import { sessionTitle, type SessionSummary } from "../session";
import type { OpenedSession, SessionPlace } from "../session/feature";
import type { CommandReply, CommandRequest } from "../session/protocol";
import { quoteLines, readTab } from "../terminal/answer";
import { suggestLine } from "../terminal/suggest";
import { tabIsOpen } from "../terminal/terminals";
import { commandStore } from "./commandStore";
import { listText, portText, startText } from "./replies";
import { commandRuns, isLive, isRun, launch, portTaken, stopRun, type CommandRun, type HeldPort } from "./runs";
import { takenPort } from "./commandText";

const LOOK_EVERY = 250;
const ADDRESS_WAIT = 30_000;
// Nothing says when one without an address is up, only when it ended.
const PLAIN_WAIT = 10_000;
const LINES_ON_FAILURE = 40;

async function placeOf(sessionId: string): Promise<SessionPlace> {
  const opened = await invoke<OpenedSession>("open_session", { sessionId });
  return { sessionId, cwd: opened.cwd, branch: opened.worktreeBranch, port: opened.port };
}

const stateOf = (run: CommandRun) => ({ phase: run.phase(), address: run.address() });

async function settled(run: CommandRun) {
  const until = Date.now() + (run.awaited ? ADDRESS_WAIT : PLAIN_WAIT);
  while (["starting", "running"].includes(run.phase()) && tabIsOpen(run.sessionId, run.id) && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY));
  }
}

async function takenText(place: SessionPlace, held: HeldPort) {
  if (!held.by) return portText(held, null);
  const { name, sessionId } = held.by;
  if (sessionId === place.sessionId) return portText(held, `“${name}” in this session`);
  const sessions = await executeCommand<SessionSummary[]>("session.list").catch(() => []);
  const session = sessions.find(({ id }) => id === sessionId);
  return portText(held, `“${name}” in ${session ? `the session “${sessionTitle(session)}”` : "another session"}`);
}

async function start(place: SessionPlace, name: string, { port, allowed }: CommandRequest): Promise<CommandReply> {
  const outcome = await launch(place, name, { port, by: "claude", allowed });
  if (!outcome) return { error: `“${name}” is being started already. Look at command_list in a moment.` };
  if (!isRun(outcome)) {
    if (outcome.kind === "problem") return { error: `${outcome.title}. ${outcome.body}` };
    if (outcome.kind === "port") return { error: await takenText(place, outcome) };
    const { command, folder, was } = outcome.commands.find((one) => one.name === name)!;
    return { ask: { name, command, folder, ...(was && { was }) } };
  }
  const held = commandRuns.held(place.sessionId);
  if (held?.kind === "ask" && held.name === name) commandRuns.letGo(place.sessionId);
  await settled(outcome);
  const state = stateOf(outcome);
  const ended = outcome.ended();
  if (!ended && !tabIsOpen(outcome.sessionId, outcome.id)) return { error: `The user closed the tab of “${name}”.` };
  // What the user started is only read with their yes.
  const output = ended && outcome.by === "claude" ? ended.output : "";
  const taken = state.phase === "failed" && outcome.command ? takenPort(ended?.output ?? "") : null;
  if (taken) return { error: await takenText(place, await portTaken(outcome.place, outcome.command!, taken)) };
  const text = startText(name, state, output && quoteLines(name, output, LINES_ON_FAILURE));
  return state.phase === "failed" ? { error: text } : { text };
}

async function output(run: CommandRun, { lines, reading }: CommandRequest): Promise<CommandReply> {
  const own = run.by === "claude";
  if (tabIsOpen(run.sessionId, run.id)) {
    const { ask, ...reply } = await readTab(run.id, run.name, { lines, allowed: reading, own });
    return { ...reply, read: ask };
  }
  if (!own && !reading) return { read: run.name };
  const said = run.ended()?.output;
  return said ? { text: quoteLines(run.name, said, lines) } : { text: `“${run.name}” printed nothing.` };
}

async function answer(request: CommandRequest): Promise<CommandReply> {
  const { sessionId, action, command = "" } = request;
  const asked = request.name?.trim() ?? "";
  if (action === "suggest") return suggestLine(await placeOf(sessionId), asked, command);

  const same = (name: string) => name.toLowerCase() === asked.toLowerCase();
  if (action === "stop" || action === "output") {
    const run = commandRuns.of(sessionId).find(({ name }) => same(name));
    if (!run || (action === "stop" && !isLive(run))) return { error: `“${asked}” doesn't run in this session.` };
    if (action === "output") return output(run, request);
    stopRun(run);
    return { text: `“${run.name}” is stopped.` };
  }

  const place = await placeOf(sessionId);
  const { commands, problem } = await commandStore.look(place.cwd ?? "");
  if (problem) return { error: problem };
  if (action === "list") {
    const runOf = (name: string) => commandRuns.named(sessionId, name);
    return { text: listText(commands, (name) => (runOf(name) ? stateOf(runOf(name)!) : null)) };
  }
  const found = commands.find(({ name }) => same(name));
  if (found) return start(place, found.name, request);
  const names = commands.map(({ name }) => `“${name}”`).join(", ");
  return { error: `No saved command is called “${asked}”. ${names ? `There are: ${names}.` : "None are saved."}` };
}

export async function answerCommand(request: CommandRequest) {
  const reply = await answer(request).catch((error): CommandReply => ({ error: String(error) }));
  await invoke("respond_command", { requestId: request.requestId, ...reply }).catch((error) =>
    console.error("[commands] could not answer Claude", error),
  );
}
