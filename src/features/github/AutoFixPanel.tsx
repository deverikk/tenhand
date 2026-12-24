import { createSignal, For, Match, Show, Switch as Pick } from "solid-js";
import { executeCommand } from "../../core";
import { SelectMenu } from "../../ui/SelectMenu";
import { Switch } from "../../ui/SettingRow";
import { Spinner } from "../../ui/Spinner";
import { Strip } from "../../ui/Strip";
import { sessionStatus } from "../session";
import {
  BUDGET_CHOICES,
  DEFAULTS,
  fixKey,
  shortSha,
  TRY_CHOICES,
  watchLine,
  type Answered,
  type AutoFix,
  type FixSettings,
  type LogStep,
  type newFix,
  type Watch,
} from "./autofix";
import { autofix } from "./autofixStore";
import { AttentionIcon, CheckMarkIcon, ChevronIcon, ClockIcon } from "./icons";
import { dismissOnOutside } from "./MergeBox";
import "./AutoFixPanel.css";

type FixablePull = Parameters<typeof newFix>[0];

const SHOWN_STEPS = 5;

const openSession = (sessionId: string) =>
  void executeCommand("session.show", { sessionId }).catch((error) =>
    console.error("[github] could not open the session", error),
  );

export function AutoFixSwitch(props: { pull: FixablePull }) {
  const [open, setOpen] = createSignal(false);
  const fix = () => autofix.of(props.pull.repo, props.pull.number);
  const toggle = (on: boolean) =>
    on ? autofix.turnOn(props.pull) : void autofix.turnOff(fixKey(props.pull.repo, props.pull.number));
  return (
    <span class="af-switch">
      <span
        class="af-switch-main"
        data-tip="Claude fixes what goes wrong here and pushes it. Works while Tenhand is running; nothing happens while this PC sleeps."
      >
        <span aria-hidden="true">Fix by itself</span>
        <Switch label="Fix by itself" checked={fix()?.on ?? false} onChange={toggle} />
      </span>
      <button
        type="button"
        class="pr-button icon quiet"
        aria-label="What to fix"
        aria-expanded={open()}
        onClick={() => setOpen(!open())}
      >
        <ChevronIcon />
      </button>
      <Show when={open()}>
        <Options pull={props.pull} fix={fix()} onToggle={toggle} onClose={() => setOpen(false)} />
      </Show>
    </span>
  );
}

function Options(props: { pull: FixablePull; fix: AutoFix | undefined; onToggle(on: boolean): void; onClose(): void }) {
  let menu!: HTMLDivElement;
  dismissOnOutside(
    () => menu,
    () => props.onClose(),
  );
  const settings = (): FixSettings => props.fix ?? DEFAULTS;
  const change = (patch: Partial<FixSettings>) => autofix.setUp(props.pull, patch);
  const Tick = (tick: { of: keyof Watch; label: string; detail?: string }) => (
    <label class="af-tick">
      <input
        type="checkbox"
        checked={settings().watch[tick.of]}
        onChange={(event) => change({ watch: { ...settings().watch, [tick.of]: event.currentTarget.checked } })}
      />
      <span>
        {tick.label}
        <Show when={tick.detail}>
          <small>{tick.detail}</small>
        </Show>
      </span>
    </label>
  );
  return (
    <div class="af-options" role="dialog" aria-label="Fix by itself" ref={menu}>
      <div class="af-row">
        <b>Fix by itself</b>
        <Switch label="Fix by itself" checked={props.fix?.on ?? false} onChange={(on) => props.onToggle(on)} />
      </div>
      <Tick of="checks" label="Failed checks" />
      <Tick of="conflicts" label={`Conflicts with ${props.pull.base}`} />
      <Tick of="comments" label="Review comments" detail="From people who can write to this repository" />
      <div class="af-row">
        <span>Tries for each problem</span>
        <SelectMenu
          below
          label="Tries for each problem"
          value={String(settings().tries)}
          text={String(settings().tries)}
          options={TRY_CHOICES.map((tries) => ({ value: String(tries), label: String(tries) }))}
          onSelect={(value) => change({ tries: Number(value) })}
        />
      </div>
      <div class="af-row">
        <span>Spend at most</span>
        <SelectMenu
          below
          label="Spend at most"
          value={String(settings().budget)}
          text={`$${settings().budget}`}
          options={BUDGET_CHOICES.map((usd) => ({ value: String(usd), label: `$${usd}` }))}
          onSelect={(value) => change({ budget: Number(value) })}
        />
      </div>
      <p class="af-note">
        Claude pushes fixes to this branch. It never merges, approves or force pushes, and this turns itself off when
        the pull request closes.
      </p>
    </div>
  );
}

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const EyeIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
    <circle cx="8" cy="8" r="2" />
  </svg>
);

const PencilIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3 13l.6-2.8L10.8 3a1.3 1.3 0 0 1 1.9 0l.3.3a1.3 1.3 0 0 1 0 1.9L5.8 12.4 3 13z" />
  </svg>
);

function Mark(props: { mark: LogStep["mark"] }) {
  return (
    <span class="af-mark" classList={{ ok: props.mark === "ok" }} aria-hidden="true">
      <Pick>
        <Match when={props.mark === "bad"}>
          <span class="af-diamond" />
        </Match>
        <Match when={props.mark === "fix"}>
          <PencilIcon />
        </Match>
        <Match when={props.mark === "ok"}>
          <CheckMarkIcon />
        </Match>
        <Match when={props.mark === "note"}>
          <span class="af-dot" />
        </Match>
      </Pick>
    </span>
  );
}

export function AutoFixPanel(props: {
  fix: AutoFix;
  onShowThreads(): void;
  onPostReply(thread: Answered): Promise<void>;
}) {
  const key = () => fixKey(props.fix.repo, props.fix.number);
  const [all, setAll] = createSignal(false);
  const [problem, setProblem] = createSignal<string>();
  const [working, setWorking] = createSignal(false);
  const steps = () => (all() ? props.fix.log : props.fix.log.slice(-SHOWN_STEPS));
  const waiting = () => autofix.wait(key());
  const attempt = async (work: () => Promise<unknown>) => {
    setWorking(true);
    setProblem(undefined);
    try {
      await work();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setWorking(false);
    }
  };
  const more = () => {
    const { why } = props.fix.stopped!;
    if (why === "tries") return props.fix.tries === 1 ? "Try again" : `${props.fix.tries} more tries`;
    return why === "budget" ? `Allow $${DEFAULTS.budget} more` : "Try again";
  };

  return (
    <section class="af-panel" aria-label="Fixing by itself">
      <Pick>
        <Match when={props.fix.stopped}>
          {(stopped) => (
            <div class="af-ask" role="alert">
              <b>{stopped().title}</b>
              <span>{stopped().detail}</span>
              <Show when={stopped().ready}>
                {(ready) => <span class="af-files pr-mono">{ready().files.slice(0, 4).join(", ")}</span>}
              </Show>
              <Show when={stopped().said}>{(said) => <blockquote>{said()}</blockquote>}</Show>
              <div class="af-buttons">
                <Show when={stopped().sessionId}>
                  {(id) => (
                    <button type="button" class="strip-button" onClick={() => openSession(id())}>
                      {stopped().ready ? "Look" : "See what it tried"}
                    </button>
                  )}
                </Show>
                <Show
                  when={stopped().ready}
                  fallback={
                    <button type="button" class="strip-button" onClick={() => autofix.goOn(key())}>
                      {more()}
                    </button>
                  }
                >
                  <button
                    type="button"
                    class="strip-button"
                    disabled={working()}
                    onClick={() => void attempt(() => autofix.publishReady(key()))}
                  >
                    {working() ? "Pushing…" : "Allow and push"}
                  </button>
                </Show>
                <button type="button" class="strip-button quiet" onClick={() => void autofix.turnOff(key())}>
                  Turn off
                </button>
              </div>
            </div>
          )}
        </Match>
        <Match when={props.fix.trying}>
          {(trying) => {
            const limit = () => autofix.limit(trying().sessionId);
            const asks = () => sessionStatus(trying().sessionId) === "waiting";
            return (
              <Strip
                title={
                  limit()
                    ? "Limit reached"
                    : asks()
                      ? "Claude is asking you something"
                      : trying().kind === "conflicts"
                        ? `Claude is resolving conflicts with ${props.fix.base}`
                        : `Claude is fixing ${trying().label}`
                }
                body={limit() ?? `Try ${trying().try} of ${props.fix.tries}`}
                icon={limit() ? <ClockIcon /> : asks() ? <AttentionIcon /> : <Spinner />}
              >
                <button
                  type="button"
                  class="strip-button"
                  data-tip="Stops Claude and turns this off. What is already pushed stays."
                  onClick={() => void autofix.turnOff(key())}
                >
                  Stop
                </button>
                <button
                  type="button"
                  class="strip-button"
                  classList={{ primary: asks(), quiet: !asks() }}
                  onClick={() => openSession(trying().sessionId)}
                >
                  Open session
                </button>
              </Strip>
            );
          }}
        </Match>
        <Match when={waiting()}>
          {(now) => (
            <Pick>
              <Match when={now().kind === "yours" && (now() as { detail: string; canStart: boolean })}>
                {(yours) => (
                  <Strip title="You're working on this branch" body={yours().detail} icon={<ClockIcon />}>
                    <Show when={yours().canStart}>
                      <button
                        type="button"
                        class="strip-button"
                        data-tip="Starts beside your changes. Commits you haven't pushed go out with the fix."
                        onClick={() => void autofix.fixNow(key())}
                      >
                        Fix now
                      </button>
                    </Show>
                  </Strip>
                )}
              </Match>
              <Match when={now().kind === "busy" && (now() as { sessionId: string })}>
                {(busy) => (
                  <Strip
                    title="Another reply is running on this branch"
                    body="Fixing waits until it's done"
                    icon={<ClockIcon />}
                  >
                    <button type="button" class="strip-button quiet" onClick={() => openSession(busy().sessionId)}>
                      Open session
                    </button>
                  </Strip>
                )}
              </Match>
              <Match when={now().kind === "trouble" && (now() as { detail: string })}>
                {(trouble) => (
                  <Strip failed title="Couldn't look at this pull request" body={trouble().detail}>
                    <button type="button" class="strip-button" onClick={() => void autofix.lookAgain(key())}>
                      Try again
                    </button>
                  </Strip>
                )}
              </Match>
            </Pick>
          )}
        </Match>
      </Pick>

      <Show when={problem()}>{(text) => <Strip failed title="That didn't work" body={text()} />}</Show>

      <Show when={steps().length}>
        <ol class="af-steps">
          <Show when={!all() && props.fix.log.length > SHOWN_STEPS}>
            <li>
              <button type="button" class="pr-button quiet" onClick={() => setAll(true)}>
                Show {props.fix.log.length - SHOWN_STEPS} earlier
              </button>
            </li>
          </Show>
          <For each={steps()}>
            {(step) => (
              <li class="af-step">
                <time>{clock(step.at)}</time>
                <Mark mark={step.mark} />
                <span class="af-text">{step.text}</span>
                <span class="af-side">{step.note}</span>
              </li>
            )}
          </For>
        </ol>
      </Show>

      <For each={props.fix.answered}>
        {(thread) => (
          <Strip
            title={
              thread.sha ? `Fixed in ${shortSha(thread.sha)}. A reply is ready` : "This is for you, so Claude left it"
            }
            body={thread.where}
            icon={thread.sha ? <CheckMarkIcon /> : <AttentionIcon />}
            onDismiss={() => autofix.putAway(key(), thread.id)}
          >
            <Show
              when={thread.sha}
              fallback={
                <button type="button" class="strip-button" onClick={() => props.onShowThreads()}>
                  Reply
                </button>
              }
            >
              <button type="button" class="strip-button quiet" onClick={() => props.onShowThreads()}>
                Read it
              </button>
              <button
                type="button"
                class="strip-button"
                disabled={working()}
                onClick={() => void attempt(() => props.onPostReply(thread))}
              >
                Post reply
              </button>
            </Show>
          </Strip>
        )}
      </For>
      <Show when={props.fix.watch.comments && props.fix.ignored}>
        <Strip
          title={`${props.fix.ignored} ${props.fix.ignored === 1 ? "comment isn't" : "comments aren't"} acted on`}
          body={`From ${props.fix.ignored === 1 ? "someone" : "people"} who can't write to this repository`}
          icon={<AttentionIcon />}
        >
          <button type="button" class="strip-button" onClick={() => props.onShowThreads()}>
            Show
          </button>
        </Strip>
      </Show>
      <p class="af-foot">
        <EyeIcon />
        {watchLine(props.fix)}
      </p>
    </section>
  );
}
