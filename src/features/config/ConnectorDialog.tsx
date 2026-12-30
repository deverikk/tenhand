import { createMemo, createSignal, createUniqueId, Index, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { SelectMenu } from "../../ui/SelectMenu";
import { Spinner } from "../../ui/Spinner";
import { Strip } from "../../ui/Strip";
import { exitDialog } from "../../ui/motion";
import "../../ui/Confirm.css";
import { projectFor } from "../session";
import { configProject } from "./configProject";
import {
  isAddress,
  mainLine,
  nameProblem,
  readPasted,
  scopeOptions,
  valuesOf,
  withValues,
  type Config,
  type ConnectorScope,
  type FoundConnector,
  type Pasted,
  type Value,
} from "./connectors";
import { connectorStore as store } from "./connectorStore";
import { trapFocus } from "./dialog";
import { CrossIcon, EyeIcon, KeyIcon } from "./icons";

export function ConnectorDialog(props: {
  change?: FoundConnector;
  /** What the fields begin with, when it was found somewhere. */
  start?: Pasted;
  attempt(work: () => Promise<unknown>): Promise<void>;
  onClose(): void;
}) {
  const id = createUniqueId();
  let dialog!: HTMLDivElement;
  let first!: HTMLTextAreaElement;
  let closed = false;
  const returnTo = document.activeElement as HTMLElement | null;
  const before = props.change;
  const from = before ?? props.start;
  const project = projectFor(configProject.folder()).name;
  const [text, setText] = createSignal(from ? mainLine(from.config) : "");
  const [typedName, setTypedName] = createSignal(from?.name ?? null);
  const [scope, setScope] = createSignal<ConnectorScope>(before?.scope ?? "user");
  const [values, setValues] = createSignal<Value[]>(from ? valuesOf(from.config) : []);
  const [seen, setSeen] = createSignal<number[]>([]);
  /** Everything that came along, of which the first field only shows the address or command. */
  const [whole, setWhole] = createSignal<Config>(from?.config ?? {});
  const [busy, setBusy] = createSignal(false);
  const [problem, setProblem] = createSignal("");

  onMount(() => first.focus());
  onCleanup(() => (closed = true));
  const close = () => {
    props.onClose();
    returnTo?.focus();
  };

  const read = createMemo(() => readPasted(text()));
  const pasted = () => {
    const now = read();
    return now && "pasted" in now ? now.pasted : null;
  };
  const mistake = () => {
    const now = read();
    return now && "problem" in now ? now.problem : null;
  };
  const name = () => typedName() ?? pasted()?.name ?? "";
  const address = () => !!pasted() && isAddress(pasted()!.config);
  const nameMistake = () => {
    if (!name()) return null;
    const own = before?.scope === scope() ? before.name : null;
    return nameProblem(
      name(),
      store.taken(scope()).filter((one) => one !== own),
    );
  };
  const config = () => withValues(pasted()!.config, values(), whole());
  const ready = () => !!pasted() && !!name() && !nameMistake() && !busy();
  const type = (next: string) => {
    setText(next);
    setProblem("");
  };
  /** Sorts a pasted block into the fields, which also hides its keys. */
  const sortOut = (next: string) => {
    type(next);
    const found = pasted();
    if (!found || mainLine(found.config) === next.trim()) return;
    if (!before) setTypedName(found.name);
    setWhole({ ...whole(), ...found.config });
    setValues(valuesOf(found.config));
    setText(mainLine(found.config));
  };
  const setValue = (index: number, change: Partial<Value>) =>
    setValues((all) => all.map((one, i) => (i === index ? { ...one, ...change } : one)));

  const keep = async (signIn: boolean) => {
    const saving = {
      name: name(),
      scope: scope(),
      config: config(),
      before,
    };
    setBusy(true);
    try {
      await store.save(saving);
      if (closed) return;
      close();
      if (signIn) void props.attempt(() => store.signIn(saving.name));
    } catch (reason) {
      setProblem(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  const go = async () => {
    if (!ready()) return;
    setBusy(true);
    setProblem("");
    try {
      const found = await store.tryOut(name(), config());
      if (closed) return;
      if (found?.status === "connected" || found?.status === "needs-auth") {
        // One that only changed may still be signed in, which the test can't see.
        return await keep(found.status === "needs-auth" && !before);
      }
      setProblem(found?.error ?? "It didn't answer in time.");
    } catch (reason) {
      setProblem(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Portal>
      <div
        class="confirm-layer"
        ref={exitDialog}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.target instanceof HTMLInputElement)) {
            e.preventDefault();
            void go();
          } else trapFocus(e, dialog, close);
        }}
      >
        <div class="confirm-scrim" onPointerDown={close} />
        <div
          class="confirm config-add"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          tabIndex={-1}
          ref={dialog}
        >
          <h2 id={`${id}-title`}>{before ? `Edit ${before.name}` : "Add a connector"}</h2>
          <div class="config-dialog">
            <div class="config-field">
              <label class="config-label" for={`${id}-main`}>
                Address or command
              </label>
              <textarea
                id={`${id}-main`}
                class="config-input area mono"
                rows={2}
                spellcheck={false}
                placeholder="https://mcp.sentry.dev/mcp"
                ref={first}
                value={text()}
                onInput={(e) =>
                  e.inputType === "insertFromPaste" ? sortOut(e.currentTarget.value) : type(e.currentTarget.value)
                }
                onChange={(e) => sortOut(e.currentTarget.value)}
              />
              <span class="config-hint" classList={{ bad: !!mistake() }}>
                {mistake() ??
                  (!pasted()
                    ? "Paste what the service's page gives you: an address, a command or a block of JSON."
                    : address()
                      ? "An address on the web. If it needs you to sign in, that comes next."
                      : "Starts a program on your computer, so only add one you trust.")}
              </span>
            </div>
            <div class="config-field">
              <label class="config-label" for={`${id}-name`}>
                Name
              </label>
              <input
                id={`${id}-name`}
                type="text"
                class="config-input"
                spellcheck={false}
                value={name()}
                onInput={(e) => setTypedName(e.currentTarget.value.trim())}
              />
              <Show when={nameMistake()}>
                <span class="config-hint bad">{nameMistake()}</span>
              </Show>
            </div>
            <Show when={pasted()}>
              <div class="config-field" role="group" aria-label={address() ? "Headers" : "Keys and settings"}>
                <span class="config-label">{address() ? "Headers" : "Keys and settings"}</span>
                <div class="config-values">
                  <Index each={values()}>
                    {(value, index) => (
                      <div class="config-value">
                        <input
                          type="text"
                          class="config-input mono"
                          aria-label="Name"
                          placeholder={address() ? "Authorization" : "API_KEY"}
                          spellcheck={false}
                          value={value().name}
                          onInput={(e) => setValue(index, { name: e.currentTarget.value })}
                        />
                        <input
                          type={seen().includes(index) ? "text" : "password"}
                          class="config-input mono"
                          aria-label={`Value of ${value().name}`}
                          autocomplete="off"
                          spellcheck={false}
                          value={value().value}
                          onInput={(e) => setValue(index, { value: e.currentTarget.value })}
                        />
                        <button
                          type="button"
                          class="config-icon-button"
                          aria-label="Show value"
                          aria-pressed={seen().includes(index)}
                          onClick={() =>
                            setSeen((all) => (all.includes(index) ? all.filter((i) => i !== index) : [...all, index]))
                          }
                        >
                          <EyeIcon />
                        </button>
                        <button
                          type="button"
                          class="config-icon-button"
                          aria-label={`Remove ${value().name}`}
                          onClick={() => {
                            setSeen([]);
                            setValues((all) => all.filter((_, i) => i !== index));
                          }}
                        >
                          <CrossIcon />
                        </button>
                      </div>
                    )}
                  </Index>
                  <button
                    type="button"
                    class="strip-button quiet"
                    onClick={() => setValues((all) => [...all, { name: "", value: "" }])}
                  >
                    {address() ? "Add a header" : "Add a key or setting"}
                  </button>
                </div>
              </div>
            </Show>
            <div class="config-field config-form">
              <span class="config-label">For</span>
              <SelectMenu
                below
                label="For"
                value={scope()}
                text={scopeOptions(project).find(({ value }) => value === scope())!.label}
                options={scopeOptions(project, !!configProject.folder())}
                onSelect={setScope}
              />
            </div>
            <Show when={scope() === "project"}>
              <p class="config-with-icon">
                <KeyIcon />
                Goes into .mcp.json. Keys stay in Windows on this computer, so others add their own.
              </p>
            </Show>
          </div>
          <Show when={problem()}>
            <div class="config-add-problem">
              <Strip failed title={`${name()} didn't work`} body={problem()}>
                <button type="button" class="strip-button" disabled={busy()} onClick={() => void keep(false)}>
                  {before ? "Save anyway" : "Add anyway"}
                </button>
              </Strip>
            </div>
          </Show>
          <div class="confirm-foot">
            <Show when={busy()}>
              <span class="config-busy" role="status">
                <Spinner /> Trying it out
              </span>
            </Show>
            <button type="button" class="confirm-cancel" onClick={close}>
              Cancel
            </button>
            <button type="button" class="confirm-action" disabled={!ready()} onClick={() => void go()}>
              {before ? "Test and save" : "Test and add"}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
