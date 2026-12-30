import {
  createEffect,
  createResource,
  createSignal,
  createUniqueId,
  For,
  Match,
  on,
  onMount,
  Show,
  Switch,
} from "solid-js";
import { Portal } from "solid-js/web";
import { SelectMenu } from "../../ui/SelectMenu";
import { exitDialog } from "../../ui/motion";
import "../../ui/Confirm.css";
import { samePath } from "../session/paths";
import { configProject } from "./configProject";
import { connectorStore } from "./connectorStore";
import { trapFocus } from "./dialog";
import {
  ABOUTS,
  describeRule,
  kindLabel,
  KINDS,
  readRule,
  ruleMistake,
  tooWide,
  writeRules,
  type About,
  type Kind,
  type Rule,
} from "./permissions";
import { permissionStore as store } from "./permissionStore";
import { covered } from "./suggestRules";

const LATEST = 50;

export function RuleDialog(props: { kind: Kind; change?: Rule; onClose(): void }) {
  const id = createUniqueId();
  let dialog!: HTMLDivElement;
  let field: HTMLInputElement | undefined;
  const returnTo = document.activeElement as HTMLElement | null;
  const before = props.change;
  const start = before ? readRule(before.rule) : { about: "command" as const, text: "", exact: false };
  const [about, setAbout] = createSignal<About>(start.about);
  const [text, setText] = createSignal(start.text);
  const [exact, setExact] = createSignal(start.exact);
  const [kind, setKind] = createSignal<Kind>(props.kind);
  const [file, setFile] = createSignal(before?.file ?? store.places()[0].file);
  // A command that's forbidden in one shell and not in the other isn't forbidden.
  const [typedShell, setTypedShell] = createSignal<boolean | null>(before ? false : null);
  const powershell = () => typedShell() ?? kind() !== "allow";
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal("");

  onMount(() => (field ?? dialog).focus());
  createEffect(on(about, () => queueMicrotask(() => field?.focus()), { defer: true }));
  createEffect(() => {
    if (about() === "tool") void connectorStore.start();
  });
  const close = () => {
    props.onClose();
    returnTo?.focus();
  };

  const place = () => store.places().find((one) => samePath(one.file, file())) ?? store.places()[0];
  const kindOf = () => ABOUTS.find(({ value }) => value === about())!;
  const written = () =>
    writeRules(about(), text(), {
      folder: configProject.folder(),
      everywhere: place().origin === "yours",
      exact: exact(),
      powershell: powershell(),
    });
  const mistake = () => written().map((rule) => ruleMistake(rule, kind()))[0] ?? null;
  const wide = () => (kind() === "allow" ? (written().map(tooWide).find(Boolean) ?? null) : null);
  const [approved] = createResource(() => store.approved().catch(() => []));
  const helped = () => {
    if (about() !== "command" || kind() !== "allow" || !written().length || mistake()) return null;
    const all = approved()?.slice(0, LATEST) ?? [];
    const count = covered(all, written());
    return count ? `Would have covered ${count} of the last ${all.length} commands you allowed` : null;
  };
  const ready = () => written().length > 0 && !mistake() && !saving();
  const tools = () =>
    connectorStore.list().flatMap(({ label, state }) => {
      if (!state?.tools.length) return [];
      const all = state.tools[0].id.replace(/^(mcp__.+?)__.*$/, "$1");
      return [
        { value: all, label: `Everything in ${label}` },
        ...state.tools.map(({ id: value, name }) => ({ value, label: name, note: label })),
      ];
    });

  const go = async () => {
    if (!ready()) return;
    setSaving(true);
    setError("");
    try {
      const after = written().map((rule) => ({ file: place().file, kind: kind(), rule }));
      await store.change(before ? [before] : [], after);
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setSaving(false);
    }
  };

  return (
    <Portal>
      <div
        class="confirm-layer"
        ref={exitDialog}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.target instanceof HTMLInputElement && !wide()) {
            e.preventDefault();
            void go();
          } else trapFocus(e, dialog, close);
        }}
      >
        <div class="confirm-scrim" onPointerDown={close} />
        <div
          class="confirm config-add rule"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          tabIndex={-1}
          ref={dialog}
        >
          <h2 id={`${id}-title`}>{before ? "Edit the rule" : "Add a rule"}</h2>
          <div class="config-dialog config-form">
            <div class="config-pair">
              <div class="config-field">
                <span class="config-label">What</span>
                <SelectMenu
                  below
                  label="What"
                  value={about()}
                  text={kindOf().label}
                  options={ABOUTS.map(({ value, label, detail }) => ({ value, label, note: detail }))}
                  onSelect={(next) => {
                    setText(next === "own" ? (written()[0] ?? "") : "");
                    setAbout(next);
                  }}
                />
              </div>
              <div class="config-field">
                <span class="config-label">Answer</span>
                <SelectMenu
                  below
                  label="Answer"
                  value={kind()}
                  text={kindLabel(kind())}
                  options={KINDS.map(({ kind: value, label }) => ({ value, label }))}
                  onSelect={setKind}
                />
              </div>
            </div>
            <Show
              when={about() !== "tool"}
              fallback={
                <div class="config-field">
                  <span class="config-label">Tool</span>
                  <Show
                    when={tools().length}
                    fallback={
                      <span class="config-hint">
                        {connectorStore.list().some(({ phase }) => phase === "looking")
                          ? "Asking your connectors for their tools"
                          : "None of your connectors has tools right now."}
                      </span>
                    }
                  >
                    <SelectMenu
                      below
                      label="Tool"
                      value={text()}
                      text={text() ? describeRule({ rule: text(), origin: "yours" }) : "Pick one"}
                      options={tools()}
                      onSelect={setText}
                    />
                  </Show>
                </div>
              }
            >
              <div class="config-field">
                <label class="config-label" for={`${id}-text`}>
                  {about() === "command" && exact() ? "That is exactly" : kindOf().field}
                </label>
                <input
                  id={`${id}-text`}
                  type="text"
                  class="config-input mono"
                  spellcheck={false}
                  autocomplete="off"
                  placeholder={kindOf().example}
                  ref={field}
                  value={text()}
                  onInput={(e) => setText(e.currentTarget.value)}
                />
                <span class="config-hint" classList={{ bad: !!mistake() }}>
                  <Switch>
                    <Match when={mistake()}>{mistake()}</Match>
                    <Match when={written().length}>
                      {about() === "own" ? "" : "Written as "}
                      <For each={about() === "own" ? [] : written()}>
                        {(rule, index) => (
                          <>
                            {index() ? " and " : ""}
                            <span class="config-mono">{rule}</span>
                          </>
                        )}
                      </For>
                      {about() === "own" ? describeRule({ rule: text(), origin: place().origin }) : ""}
                    </Match>
                  </Switch>
                </span>
              </div>
            </Show>
            <Show when={helped()}>
              <span class="config-hint" role="status">
                {helped()}
              </span>
            </Show>
            <Show when={about() === "command"}>
              <div class="config-ticks">
                <label class="config-tick">
                  <input type="checkbox" checked={exact()} onChange={(e) => setExact(e.currentTarget.checked)} />
                  Only this exact command
                </label>
                <label class="config-tick">
                  <input
                    type="checkbox"
                    checked={powershell()}
                    onChange={(e) => setTypedShell(e.currentTarget.checked)}
                  />
                  In PowerShell too
                </label>
              </div>
            </Show>
            <div class="config-field">
              <span class="config-label">For</span>
              <SelectMenu
                below
                label="For"
                value={place().file}
                text={`${place().label}: ${place().note}`}
                options={store.places().map((one) => ({ value: one.file, label: one.label, detail: one.note }))}
                onSelect={setFile}
              />
            </div>
            <Show when={wide()}>
              {(warning) => (
                <p class="config-with-icon config-wide" role="alert">
                  <span class="config-tone bad" aria-hidden="true" />
                  <span>
                    <b>{warning().title}</b>
                    {warning().body}
                  </span>
                </p>
              )}
            </Show>
          </div>
          <Show when={error()}>
            <p class="config-dialog-error" role="alert">
              {error()}
            </p>
          </Show>
          <div class="confirm-foot">
            <button type="button" class="confirm-cancel" onClick={close}>
              Cancel
            </button>
            <Show when={wide() && !saving()}>
              <button
                type="button"
                class="confirm-cancel"
                onClick={() => {
                  setText("");
                  field?.focus();
                }}
              >
                Make it narrower
              </button>
            </Show>
            <button
              type="button"
              class="confirm-action"
              classList={{ danger: !!wide() }}
              disabled={!ready()}
              onClick={() => void go()}
            >
              {wide()?.action ?? (before ? "Save" : "Add rule")}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
