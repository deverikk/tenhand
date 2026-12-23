import { createSignal, For, Match, Show, Switch } from "solid-js";
import { Switch as Toggle } from "../../ui/SettingRow";
import { EmptyState } from "../../ui/EmptyState";
import { Strip } from "../../ui/Strip";
import { currentProject, projectFor } from "../session";
import { adding } from "./adding";
import { ConfigList, type ListRow } from "./ConfigList";
import { drafts } from "./drafts";
import { openFile } from "./Editing";
import { HookEditor } from "./HookEditor";
import { forText, HOOK_STARTS, hookName, placeLabel, type Hook } from "./hooks";
import { hookStore as store } from "./hookStore";
import { HookIcon, LinkIcon } from "./icons";
import { keepFresh } from "./pageHelpers";
import "./Config.css";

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
  const project = () => projectFor(currentProject.folder()).name;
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
