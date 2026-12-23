import { Match, Show, Switch } from "solid-js";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { createTicking } from "../../ui/ticking";
import type { SessionPlace } from "../session/feature";
import { lookAt } from "./commandActions";
import { commandStore } from "./commandStore";
import { lasted, lineText, stoppedText } from "./commandText";
import { CheckIcon, IdleIcon, PlayIcon } from "./icons";
import { commandRuns, sendToClaude, startCommand, stopRun, type CommandRun } from "./runs";
import "./RunCommands.css";

const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : url);

export function runNote(run: CommandRun, now: number) {
  const ended = run.ended();
  if (run.phase() === "failed" && ended) return stoppedText(ended.at - run.startedAt(), ended.code);
  if (ended) return `finished after ${lasted(ended.at - run.startedAt())}`;
  const address = run.address();
  if (run.phase() === "ready" && address) return hostOf(address);
  const time = lasted(now - run.startedAt());
  return run.phase() === "starting" ? `starting, ${time}` : `running, ${time}`;
}

/** What Start runs and how it goes, for an empty preview. */
export function RunRow(props: { place: SessionPlace }) {
  const now = createTicking();
  const folder = () => props.place.cwd ?? "";
  lookAt(folder);
  const command = () => commandStore.of(folder())[0];
  const run = () => (command() ? commandRuns.named(props.place.sessionId, command().name) : undefined);
  const phase = () => run()?.phase();
  const start = () => void startCommand(props.place, command().name);
  const openPreview = () =>
    executeCommand("terminal.openPreview", { url: run()!.address() }).catch((error) =>
      console.error("[commands] could not open the preview", error),
    );

  return (
    <Show when={command()}>
      <div class="launch-row" role="group" aria-label={command().name}>
        <span class="launch-mark">
          <Switch fallback={<IdleIcon />}>
            <Match when={phase() === "starting" || phase() === "running"}>
              <Spinner />
            </Match>
            <Match when={phase() === "ready"}>
              <span class="launch-ready">
                <CheckIcon />
              </span>
            </Match>
            <Match when={phase() === "failed"}>
              <span class="launch-failed" />
            </Match>
          </Switch>
        </span>
        <b>{command().name}</b>
        <span class="launch-note" data-tip-cut>
          {run() && phase() !== "done" ? runNote(run()!, now()) : lineText(command())}
        </span>
        <Switch
          fallback={
            <button type="button" class="launch-button" onClick={start}>
              <PlayIcon />
              Start
            </button>
          }
        >
          <Match when={phase() === "ready"}>
            <button type="button" class="launch-button" onClick={() => void openPreview()}>
              Open preview
            </button>
            <button type="button" class="launch-button quiet" onClick={() => stopRun(run()!)}>
              Stop
            </button>
          </Match>
          <Match when={phase() === "starting" || phase() === "running"}>
            <button type="button" class="launch-button" onClick={() => stopRun(run()!)}>
              Stop
            </button>
          </Match>
          <Match when={phase() === "failed"}>
            <button type="button" class="launch-button" onClick={() => sendToClaude(run()!)}>
              Send to Claude
            </button>
            <button type="button" class="launch-button quiet" onClick={start}>
              Start again
            </button>
          </Match>
        </Switch>
      </div>
    </Show>
  );
}
