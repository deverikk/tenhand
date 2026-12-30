import { createSignal, For, Match, Show, Switch } from "solid-js";
import { Switch as Toggle } from "../../ui/SettingRow";
import { EmptyState } from "../../ui/EmptyState";
import { Strip } from "../../ui/Strip";
import { projectFor } from "../session";
import { configProject } from "./configProject";
import { adding } from "./adding";
import { ConfigList, type ListRow } from "./ConfigList";
import { drafts } from "./drafts";
import { openFile } from "./Editing";
import { HookEditor } from "./HookEditor";
import { askedWhen, forText, HOOK_STARTS, hookName, placeLabel, type Hook } from "./hooks";
import { hookStore as store } from "./hookStore";
import { HookIcon, LinkIcon } from "./icons";
import { keepFresh } from "./pageHelpers";
import "./Config.css";

function Asking(props: { attempt(work: () => Promise<unknown>): Promise<void> }) {
  const asked = () => store.held().asked;
  const count = () => (asked().length === 1 ? "a hook" : `${asked().length} hooks`);
  return (
    <section class="config-asks" aria-label="Hooks from the project">
      <div>
        <b>
          {projectFor(configProject.folder()).name} wants to run {count()} on your computer
        </b>
        <span class="config-hint">
          {" "}
          {asked().length === 1 ? "It came" : "They came"} with the project. Until you decide, no hooks run in it, not
          even yours.
        </span>
      </div>
      <For each={asked()}>
        {(hook) => (
          <div class="hook-asked">
            <div class="config-hint">
              {askedWhen(hook)} · <span class="mono">{hook.place}</span>
            </div>
            <Show when={hook.was}>{(was) => <pre class="hook-was">{was()}</pre>}</Show>
            <pre classList={{ "hook-now": !!hook.was }}>{hook.command}</pre>
            <Show when={hook.changedScripts.length}>
              <div class="config-hint">
                Changed since you said yes: <span class="mono">{hook.changedScripts.join(", ")}</span>
              </div>
            </Show>
          </div>
        )}
      </For>
      <div>
        <button type="button" class="strip-button primary" onClick={() => void props.attempt(() => store.answer(true))}>
          {asked().length === 1 ? "Let it run" : "Let them run"}
        </button>
        <button type="button" class="strip-button" onClick={() => void props.attempt(() => store.answer(false))}>
          {asked().length === 1 ? "Keep it off" : "Keep them off"}
        </button>
      </div>
    </section>
  );
}

export function HooksPage() {
  keepFresh(store.refresh);
  const [failed, setFailed] = createSignal("");
  const attempt = async (work: () => Promise<unknown>) => {
    setFailed("");
    try {
      await work();
    } catch (reason) {
      setFailed(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const project = () => projectFor(configProject.folder()).name;
  const rowOf = (hook: Hook): ListRow => ({
    key: hook.key,
    icon: HookIcon,
    label: hookName(hook.entry),
    about: [placeLabel(hook, project()), forText(hook.entry)].filter(Boolean).join(" · "),
    unused: store.allOff(),
    unsaved: !!drafts.get(hook.key),
    note: store.note(hook.key),
  });

  return (
    <div class="config-page">
      <ConfigList
        title="Hooks"
        add="Add a hook"
        actions={[
          ...HOOK_STARTS.map((start) => ({
            label: start.label,
            icon: <HookIcon />,
            run: () => store.begin(start),
          })),
          { label: "Empty", icon: <HookIcon />, run: () => store.begin() },
          {
            label: "From a link or file…",
            icon: <LinkIcon />,
            run: () => adding.set({ kind: "link", want: "hook" }),
          },
        ]}
        groups={store.groups().map(({ event, title, hooks }) => ({ title, tip: event, rows: hooks.map(rowOf) }))}
        current={store.current()?.key}
        onSelect={store.select}
      >
        <div class="config-list-foot">
          <span>
            <b>All hooks</b>
            <span>{store.allOff() ? "None of them runs" : "Off stops every one of them"}</span>
          </span>
          <Toggle
            label="All hooks"
            checked={!store.allOff()}
            onChange={(on) => void attempt(() => store.setAllOff(!on))}
          />
        </div>
      </ConfigList>
      <div class="config-main">
        <For each={store.broken()}>
          {({ file, line }) => (
            <Strip
              failed
              title={`Claude can't read ${file.replace(/^.*[\\/]/, "")}`}
              body={`There's a mistake on line ${line}. Hooks and rules in it are off.`}
            >
              <button type="button" class="strip-button" onClick={() => void attempt(() => openFile(file))}>
                Open the file
              </button>
            </Strip>
          )}
        </For>
        <Show when={store.held().asked.length}>
          <Asking attempt={attempt} />
        </Show>
        <Show when={!store.held().asked.length && store.held().refused}>
          <Strip
            icon={<HookIcon />}
            title="You kept this project's hooks off"
            body="While they are, your own don't run in it either"
          >
            <button type="button" class="strip-button" onClick={() => void attempt(store.askAgain)}>
              Look again
            </button>
          </Strip>
        </Show>
        <Show when={failed()}>
          <Strip failed title="That didn't work" body={failed()} onDismiss={() => setFailed("")} />
        </Show>
        <Switch
          fallback={
            <section class="config-detail empty">
              <EmptyState
                icon={<HookIcon />}
                title="Nothing runs by itself yet"
                body="A hook is a command that runs at a set moment, like formatting a file after Claude edits it."
                action={
                  <button type="button" class="empty-state-button primary" onClick={() => store.begin(HOOK_STARTS[0])}>
                    {HOOK_STARTS[0].label}
                  </button>
                }
              />
            </section>
          }
        >
          <Match when={store.error()}>
            {(error) => (
              <section class="config-detail empty">
                <Strip failed title="Couldn't read the hooks" body={error()}>
                  <button type="button" class="strip-button" onClick={() => void store.refresh()}>
                    Try again
                  </button>
                </Strip>
              </section>
            )}
          </Match>
          <Match when={store.current()}>{(hook) => <HookEditor hook={hook()} />}</Match>
        </Switch>
      </div>
    </div>
  );
}
