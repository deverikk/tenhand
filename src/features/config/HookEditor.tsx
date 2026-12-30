import { createMemo, createUniqueId, For, Show } from "solid-js";
import { askConfirm } from "../../ui/confirm";
import { SelectMenu } from "../../ui/SelectMenu";
import { projectFor } from "../session";
import { samePath } from "../session/paths";
import { configProject } from "./configProject";
import { createEditing, EditingFoot, EditingStrips, fileActions, MoreMenu } from "./Editing";
import {
  hookName,
  hookProblem,
  mainOf,
  mainText,
  placeLabel,
  readEntry,
  setEvent,
  setField,
  textOf,
  tick,
  ticked,
  typeOf,
  type Hook,
  type HookEntry,
} from "./hooks";
import { HookTry } from "./HookTry";
import { hookStore as store } from "./hookStore";
import { JustAdded } from "./JustAdded";
import { ANSWERS, COMMON, FILTER_CHOICES, momentOf, MOMENTS } from "./moments";
import { SettingLine } from "./SettingLine";

const DEFAULT = "";
const SHELLS = [
  { value: "powershell", label: "PowerShell" },
  { value: "bash", label: "Git Bash" },
  { value: DEFAULT, label: "Default", detail: "Git Bash, or PowerShell without it" },
];
const LIMITS = [10, 30, 60, 300, 600].map((seconds) => ({ value: `${seconds}`, label: secondsText(seconds) }));

function secondsText(seconds: number) {
  if (seconds < 120 || seconds % 60) return `${seconds} seconds`;
  return `${seconds / 60} minutes`;
}

const momentOptions = [
  ...COMMON.map(momentOf),
  ...MOMENTS.filter(({ event }) => !COMMON.includes(event)).map((moment) => ({ ...moment, extra: true })),
].map(({ event, label, answer, ...rest }) => ({
  value: event,
  label,
  note: "extra" in rest ? undefined : ANSWERS[answer],
  extra: "extra" in rest,
}));

export function HookEditor(props: { hook: Hook }) {
  const id = createUniqueId();
  const path = createMemo(() => props.hook.key);
  const isNew = () => !store.exists(path());
  const readOnly = () => props.hook.origin === "plugin";
  const editing = createEditing({
    path,
    onDisk: () => (isNew() ? null : textOf(props.hook.entry)),
    save: store.save,
    problem: () => hookProblem(entry()),
  });
  const entry = createMemo((): HookEntry => readEntry(editing.text()) ?? props.hook.entry);
  const write = (next: HookEntry) => editing.write(textOf(next));
  const moment = () => momentOf(entry().event);
  const choices = () => (moment().filter ? (FILTER_CHOICES[moment().filter!] ?? []) : []);
  const on = () => (moment().filter ? ticked(entry().matcher, moment().filter!) : []);
  const project = () => projectFor(configProject.folder()).name;
  const place = () => store.places().find(({ file }) => samePath(file, entry().file));
  const main = () => mainOf(entry());
  const shell = () => String(entry().hook.shell ?? DEFAULT);
  const limit = () => (typeof entry().hook.timeout === "number" ? `${entry().hook.timeout as number}` : DEFAULT);
  const limits = () => [
    { value: DEFAULT, label: "Default" },
    ...LIMITS,
    ...(limit() && !LIMITS.some(({ value }) => value === limit())
      ? [{ value: limit(), label: secondsText(Number(limit())) }]
      : []),
  ];

  const remove = async () => {
    const hook = props.hook;
    const sure = await askConfirm({
      title: `Remove ${hookName(hook.entry)}?`,
      body: "It's taken out of the settings file. This can't be undone.",
      action: "Remove",
      danger: true,
    });
    if (sure) await editing.attempt(() => store.remove(hook));
  };
  const actions = () => {
    const file = { ...editing, path: () => props.hook.entry.file };
    return fileActions(file, () => void remove());
  };

  return (
    <section class="config-detail" aria-label={hookName(entry())} onKeyDown={editing.onKeyDown}>
      <header>
        <span class="config-title">
          <b>{hookName(entry())}</b>
          <span class="config-mono">{entry().file}</span>
        </span>
        <Show when={!isNew() && !readOnly()}>
          <MoreMenu label={hookName(entry())} actions={actions()} />
        </Show>
      </header>
      <div class="config-strips">
        <EditingStrips editing={editing} />
        <JustAdded
          key={props.hook.key}
          name={hookName(entry())}
          undo={() => void editing.attempt(() => store.remove(props.hook))}
        />
      </div>
      <div class="config-body">
        <fieldset class="config-form" disabled={readOnly()}>
          <div class="config-panel">
            <SettingLine label="When" note={ANSWERS[moment().answer]} tip={entry().event}>
              <SelectMenu
                below
                label="When"
                value={entry().event}
                text={moment().label}
                options={momentOptions}
                moreLabel={`${MOMENTS.length - COMMON.length} more moments`}
                onSelect={(event) => write(setEvent(entry(), event))}
              />
            </SettingLine>
            <Show when={moment().filter}>
              <div class="config-for" role="group" aria-label="For">
                <span>
                  For
                  <span class="config-hint">
                    {entry().matcher ? "Only these" : moment().filter === "tool" ? "Every tool" : "Every time"}
                  </span>
                </span>
                <div>
                  <Show when={on()}>
                    {(values) => (
                      <For each={choices()}>
                        {(choice) => (
                          <label class="config-tick">
                            <input
                              type="checkbox"
                              checked={values().includes(choice.value)}
                              onChange={(e) =>
                                write({
                                  ...entry(),
                                  matcher: tick(entry().matcher, choice.value, e.currentTarget.checked),
                                })
                              }
                            />
                            {choice.label}
                          </label>
                        )}
                      </For>
                    )}
                  </Show>
                  <label class="config-written">
                    <span class="config-hint">Written as</span>
                    <input
                      class="config-input mono"
                      spellcheck={false}
                      placeholder="Everything"
                      value={entry().matcher ?? ""}
                      onChange={(e) => write({ ...entry(), matcher: e.currentTarget.value.trim() || null })}
                    />
                  </label>
                </div>
              </div>
            </Show>
            <Show when={typeOf(entry()) === "command"}>
              <SettingLine label="Run" note="In the folder Claude works in">
                <SelectMenu
                  below
                  label="Run"
                  value={shell()}
                  text={SHELLS.find(({ value }) => value === shell())?.label ?? shell()}
                  options={SHELLS}
                  onSelect={(next) => write(setField(entry(), "shell", next))}
                />
              </SettingLine>
            </Show>
            <SettingLine label="Stops after" note="So one that hangs doesn't hold Claude up">
              <SelectMenu
                below
                label="Stops after"
                value={limit()}
                text={limits().find(({ value }) => value === limit())!.label}
                options={limits()}
                onSelect={(next) => write(setField(entry(), "timeout", next ? Number(next) : null))}
              />
            </SettingLine>
            <SettingLine label="Kept in" note={place()?.note ?? ""}>
              <Show when={!readOnly()} fallback={placeLabel(props.hook, project())}>
                <SelectMenu
                  below
                  label="Kept in"
                  value={place()?.file ?? ""}
                  text={place()?.label ?? ""}
                  options={store.places().map(({ file, label, note }) => ({ value: file, label, detail: note }))}
                  onSelect={(file) => write({ ...entry(), file })}
                />
              </Show>
            </SettingLine>
          </div>
          <div class="config-field">
            <label class="config-label" for={`${id}-name`}>
              Name
            </label>
            <input
              id={`${id}-name`}
              class="config-input"
              placeholder={hookName(setField(entry(), "statusMessage", null))}
              value={String(entry().hook.statusMessage ?? "")}
              onInput={(e) => write(setField(entry(), "statusMessage", e.currentTarget.value))}
            />
            <span class="config-hint">Claude Code shows it while the hook runs.</span>
          </div>
          <Show
            when={main()}
            fallback={<p class="config-note">This one uses a connector's tool. Change it in the file.</p>}
          >
            {(text) => (
              <div class="config-field">
                <label class="config-label" for={`${id}-main`}>
                  {text().label}
                </label>
                <textarea
                  id={`${id}-main`}
                  class="config-text grow"
                  spellcheck={false}
                  value={mainText(entry())}
                  onInput={(e) =>
                    write({ ...entry(), hook: { ...entry().hook, [text().field]: e.currentTarget.value } })
                  }
                />
                <Show when={typeOf(entry()) === "command"}>
                  <span class="config-hint">
                    Runs on your computer without asking. It gets the details as JSON.
                    <Show when={Array.isArray(entry().hook.args)}>
                      {` It's started with ${(entry().hook.args as unknown[]).join(" ")}, which you can change in the file.`}
                    </Show>
                  </span>
                </Show>
              </div>
            )}
          </Show>
        </fieldset>
        <Show when={typeOf(entry()) === "command" && path()} keyed>
          <HookTry hook={props.hook} entry={entry()} />
        </Show>
      </div>
      <Show
        when={!readOnly()}
        fallback={
          <footer class="config-foot">
            <span>Comes with {props.hook.plugin}, so it can't be changed here.</span>
          </footer>
        }
      >
        <EditingFoot
          editing={editing}
          status={editing.draft() ? (hookProblem(entry()) ?? "Doesn't run until it's saved") : "Counts right away"}
        />
      </Show>
    </section>
  );
}
