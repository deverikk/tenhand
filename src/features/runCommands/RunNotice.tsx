import { createResource, For, Match, Show, Switch, type JSX } from "solid-js";
import { executeCommand } from "../../core";
import { ClockIcon } from "../../ui/ClockIcon";
import { Strip } from "../../ui/Strip";
import { sessionTitle, type SessionSummary } from "../session";
import type { SessionPlace } from "../session/feature";
import { lineText, stoppedText } from "./commandText";
import { openDialog } from "./dialogs";
import { CheckIcon, ShieldIcon } from "./icons";
import { runNote } from "./RunRow";
import { commandRuns, runSetup, sendToClaude, showRun, startCommand, type CommandRun, type Held } from "./runs";
import "./RunCommands.css";

const FILE = ".tenhand/project.json";
const FIRST_SHOWN = 2;

const Button = (props: { quiet?: boolean; onClick(): void; children: JSX.Element }) => (
  <button type="button" class="strip-button" classList={{ quiet: props.quiet }} onClick={() => props.onClick()}>
    {props.children}
  </button>
);

function Ask(props: { place: SessionPlace; held: Held & { kind: "ask" } }) {
  const commands = () => props.held.commands;
  const changed = () => commands().filter(({ was }) => was);
  const count = (many: number) => `${many} ${many === 1 ? "command" : "commands"}`;
  const letGo = () => commandRuns.letGo(props.place.sessionId);
  return (
    <section class="launch-ask" role="group" aria-label="This project's commands">
      <div class="launch-ask-head">
        <span class="launch-ask-icon">
          <ShieldIcon />
        </span>
        <div>
          <b>{changed().length ? "This project's commands changed" : "This project brings its own commands"}</b>
          <span>
            {count(commands().length)} from {FILE}
          </span>
        </div>
      </div>
      <div class="launch-lines">
        <For each={commands().slice(0, FIRST_SHOWN)}>
          {(command) => (
            <>
              <Show when={command.was}>
                {(was) => (
                  <span class="launch-was">
                    <span class="visually-hidden">Before: </span>
                    {lineText(was())}
                  </span>
                )}
              </Show>
              <span>{lineText(command)}</span>
            </>
          )}
        </For>
        <Show when={commands().length > FIRST_SHOWN}>
          <span class="launch-rest">{commands().length - FIRST_SHOWN} more</span>
        </Show>
      </div>
      <div class="launch-foot">
        <button
          type="button"
          class="launch-button primary"
          onClick={() =>
            openDialog({
              kind: "allow",
              place: props.place,
              name: props.held.name,
              commands: commands(),
            })
          }
        >
          Look and allow
        </button>
        <button type="button" class="launch-button quiet" onClick={letGo}>
          Not now
        </button>
      </div>
    </section>
  );
}

function PortTaken(props: { place: SessionPlace; held: Held & { kind: "port" } }) {
  const [by] = createResource(
    () => props.held.by,
    async (run) => {
      const sessions = await executeCommand<SessionSummary[]>("session.list").catch(() => []);
      const session = sessions.find(({ id }) => id === run.sessionId);
      return session ? sessionTitle(session) : run.name;
    },
  );
  const failed = () => commandRuns.named(props.place.sessionId, props.held.command.name);
  const letGo = () => {
    const run = failed();
    if (run?.phase() === "failed") commandRuns.dismiss(run);
    commandRuns.letGo(props.place.sessionId);
  };
  return (
    <Strip
      failed
      title={`Port ${props.held.port} is taken`}
      body={props.held.by ? `By “${by() ?? props.held.by.name}”` : "By another program"}
      onDismiss={letGo}
    >
      <Show when={props.held.free}>
        {(free) => (
          <Button onClick={() => void startCommand(props.place, props.held.command.name, free())}>Use {free()}</Button>
        )}
      </Show>
      <Show when={props.held.by}>
        {(run) => (
          <Button quiet onClick={() => void showRun(run())}>
            Go there
          </Button>
        )}
      </Show>
    </Strip>
  );
}

function Failed(props: { run: CommandRun }) {
  const ended = () => props.run.ended()!;
  const dismiss = () => commandRuns.dismiss(props.run);
  const again = () => void startCommand(props.run.place, props.run.name);
  return (
    <Show
      when={props.run.command && ended().packages.missing}
      fallback={
        <Strip
          failed
          title={`${props.run.name} ${stoppedText(ended().at - props.run.startedAt(), ended().code)}`}
          body={ended().line}
          onDismiss={dismiss}
        >
          <Button onClick={() => sendToClaude(props.run)}>Send to Claude</Button>
          <Show when={props.run.command}>
            <Button quiet onClick={again}>
              Start again
            </Button>
          </Show>
        </Strip>
      }
    >
      <Strip
        failed
        title="node_modules is missing"
        body={ended().packages.script ? "The setup script hasn't run here" : "Install the project's packages first"}
        onDismiss={dismiss}
      >
        <Show
          when={ended().packages.script}
          fallback={<Button onClick={() => void showRun(props.run)}>Show terminal</Button>}
        >
          <Button onClick={() => runSetup(props.run)}>Run setup</Button>
        </Show>
      </Strip>
    </Show>
  );
}

/** Under a session's header: what a command waits for, or why it stopped. */
export function RunNotice(props: { place: SessionPlace }) {
  const { sessionId } = props.place;
  const held = () => commandRuns.held(sessionId);
  const port = () => {
    const why = held();
    return why?.kind === "port" ? why : null;
  };
  const shown = () =>
    commandRuns
      .of(sessionId)
      .filter((run) => run.name !== port()?.command.name && (run.phase() === "failed" || run.phase() === "done"));
  const slow = () => commandRuns.of(sessionId).filter((run) => run.slow());

  return (
    <Show when={held() || shown().length || slow().length}>
      <div class="launch-notice">
        <Show when={held()} keyed>
          {(why) => (
            <Switch>
              <Match when={why.kind === "ask" && why}>{(ask) => <Ask place={props.place} held={ask()} />}</Match>
              <Match when={why.kind === "port" && why}>
                {(taken) => <PortTaken place={props.place} held={taken()} />}
              </Match>
              <Match when={why.kind === "problem" && why}>
                {(problem) => (
                  <Strip
                    failed
                    title={problem().title}
                    body={problem().body}
                    onDismiss={() => commandRuns.letGo(sessionId)}
                  />
                )}
              </Match>
            </Switch>
          )}
        </Show>
        <For each={shown()}>
          {(run) => (
            <Show
              when={run.phase() === "failed"}
              fallback={
                <Strip
                  icon={<CheckIcon />}
                  title={`${run.name} ${runNote(run, 0)}`}
                  onDismiss={() => commandRuns.dismiss(run)}
                />
              }
            >
              <Failed run={run} />
            </Show>
          )}
        </For>
        <For each={slow()}>
          {(run) => (
            <Strip icon={<ClockIcon />} title="No answer after 60 s" body="It still runs. The preview keeps trying">
              <Button onClick={() => void showRun(run)}>Show terminal</Button>
            </Strip>
          )}
        </For>
      </div>
    </Show>
  );
}
