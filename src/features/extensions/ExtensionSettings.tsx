import { invoke } from "@tauri-apps/api/core";
import { createResource, createSignal, For, Match, Show, Switch as Choose } from "solid-js";
import { Switch } from "../../ui/SettingRow";
import { SelectMenu } from "../../ui/SelectMenu";
import { settingsNow } from "./calls";
import { saveData, settingKey, type Setting } from "./extensions";
import { extensionStore as store } from "./extensionStore";
import { instanceOf } from "./running";

/** Drawn by Tenhand, so an extension never sees a key being typed. */
export function ExtensionSettings(props: { id: string; settings: Setting[] }) {
  const [problem, setProblem] = createSignal("");
  const [values, { refetch }] = createResource(
    () => store.ready(props.id),
    (extension) => settingsNow(extension),
  );
  const save = async (work: () => Promise<unknown>) => {
    setProblem("");
    try {
      await work();
      const now = await refetch();
      instanceOf(props.id)?.tell("settings", now);
    } catch (reason) {
      setProblem(String(reason));
    }
  };
  const set = (setting: Setting, value: unknown) => void save(() => saveData(props.id, settingKey(setting.id), value));
  const value = (setting: Setting) => values.latest?.[setting.id];

  return (
    <section class="extension-group">
      <h3>Settings</h3>
      <Show when={problem()}>
        <p class="config-hint bad extension-problem" role="alert">
          {problem()}
        </p>
      </Show>
      <For each={props.settings}>
        {(setting) => (
          <div class="extension-line">
            <span class="extension-line-text">
              <span>{setting.label}</span>
              <Show when={setting.type === "key" ? "Saved in Windows" : setting.description}>
                {(note) => <small>{setting.type === "key" && !value(setting) ? setting.description : note()}</small>}
              </Show>
            </span>
            <Choose>
              <Match when={setting.type === "text" && setting}>
                {(text) => (
                  <input
                    type="text"
                    class="config-input extension-value"
                    aria-label={setting.label}
                    placeholder={text().placeholder ?? undefined}
                    value={String(value(setting) ?? "")}
                    onChange={(e) => set(setting, e.currentTarget.value)}
                  />
                )}
              </Match>
              <Match when={setting.type === "switch"}>
                <Switch label={setting.label} checked={value(setting) === true} onChange={(on) => set(setting, on)} />
              </Match>
              <Match when={setting.type === "choice" && setting}>
                {(choice) => (
                  <SelectMenu
                    below
                    label={setting.label}
                    value={String(value(setting) ?? "")}
                    text={String(value(setting) ?? "")}
                    options={choice().options.map((option) => ({ value: option, label: option }))}
                    onSelect={(option) => set(setting, option)}
                  />
                )}
              </Match>
              <Match when={setting.type === "key"}>
                <Key
                  label={setting.label}
                  saved={value(setting) === true}
                  onSave={(key) =>
                    void save(() => invoke("save_extension_key", { id: props.id, name: setting.id, value: key }))
                  }
                />
              </Match>
            </Choose>
          </div>
        )}
      </For>
    </section>
  );
}

function Key(props: { label: string; saved: boolean; onSave(key: string | null): void }) {
  const [typing, setTyping] = createSignal(false);
  const [text, setText] = createSignal("");
  const done = () => {
    setText("");
    setTyping(false);
  };
  const save = () => {
    if (!text().trim()) return;
    props.onSave(text().trim());
    done();
  };
  return (
    <Show
      when={typing()}
      fallback={
        <>
          <button type="button" class="strip-button" onClick={() => setTyping(true)}>
            {props.saved ? "Replace" : "Add"}
          </button>
          <Show when={props.saved}>
            <button type="button" class="strip-button quiet" onClick={() => props.onSave(null)}>
              Forget
            </button>
          </Show>
        </>
      }
    >
      <input
        type="password"
        class="config-input extension-value"
        aria-label={props.label}
        autocomplete="off"
        ref={(input) => queueMicrotask(() => input.focus())}
        value={text()}
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
          if (e.key === "Escape") done();
        }}
      />
      <button type="button" class="strip-button primary" disabled={!text().trim()} onClick={save}>
        Save
      </button>
      <button type="button" class="strip-button quiet" onClick={done}>
        Cancel
      </button>
    </Show>
  );
}
