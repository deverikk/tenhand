import { invoke } from "@tauri-apps/api/core";
import { createEffect, createMemo, createSignal, on, onCleanup, Show } from "solid-js";
import { SelectMenu } from "../../ui/SelectMenu";
import { configProject } from "./configProject";
import { mainText, type Hook, type HookEntry } from "./hooks";
import { samples, testOf, verdict, type Tested } from "./hookTest";
import { folderOf } from "./updates";

/** Runs the hook as it's written now on a made-up event, and says what Claude would do. */
export function HookTry(props: { hook: Hook; entry: HookEntry }) {
  const folder = () => configProject.folder();
  const events = createMemo(() => samples(props.entry, folder()));
  const [picked, setPicked] = createSignal("");
  const sample = () => events().find(({ label }) => label === picked()) ?? events()[0];
  const given = createMemo(() => JSON.stringify(sample().input, null, 2));
  const [changed, setChanged] = createSignal<string | null>(null);
  const input = () => changed() ?? given();
  const [showing, setShowing] = createSignal(false);
  const [running, setRunning] = createSignal<string | null>(null);
  const [tested, setTested] = createSignal<Tested | null>(null);
  const [error, setError] = createSignal("");

  const stop = () => {
    const id = running();
    if (id) void invoke("stop_command", { id });
  };
  onCleanup(stop);
  const now = createMemo(() => JSON.stringify([props.entry, folder()]));
  createEffect(on(given, () => setChanged(null), { defer: true }));
  createEffect(
    on([now, input], () => {
      stop();
      setTested(null);
      setError("");
    }),
  );

  const problem = () => {
    if (!mainText(props.entry).trim()) return "There's nothing to run yet.";
    try {
      JSON.parse(input());
      return "";
    } catch {
      return "What it's given has a mistake in it.";
    }
  };
  const run = async () => {
    if (running() || problem()) return;
    const id = crypto.randomUUID();
    const [was, wasGiven] = [now(), input()];
    const plugin = props.hook.plugin ? folderOf(folderOf(props.hook.entry.file)) : null;
    setRunning(id);
    setTested(null);
    setError("");
    const same = () => was === now() && wasGiven === input();
    try {
      const line = JSON.stringify(JSON.parse(wasGiven));
      const found = await invoke<Tested>("test_hook", { id, test: testOf(props.entry, plugin, folder(), line) });
      if (same()) setTested(found);
    } catch (reason) {
      if (same()) setError(String(reason));
    }
    setRunning(null);
  };
  const said = () => {
    const found = tested();
    return found ? [...found.said.output, ...found.said.errors].join("\n").trim() : "";
  };

  return (
    <section class="config-hook-try" aria-label="Try it">
      <header>
        <b>Try it</b>
        <SelectMenu
          below
          label="On"
          value={sample().label}
          text={sample().label}
          options={events().map(({ label }) => ({ value: label, label }))}
          onSelect={setPicked}
        />
        <Show
          when={running()}
          fallback={
            <button
              type="button"
              class="strip-button"
              disabled={!!problem()}
              data-tip="The command really runs"
              onClick={() => void run()}
            >
              Run
            </button>
          }
        >
          <button type="button" class="strip-button" onClick={stop}>
            Stop
          </button>
        </Show>
      </header>
      <Show when={said()}>
        <pre>{said()}</pre>
      </Show>
      <p role="status">
        <Show
          when={tested()}
          fallback={error() || problem() || (running() ? "Running…" : "The command really runs, on a made-up event.")}
        >
          {(found) => {
            const said = () => verdict(found(), props.entry);
            return (
              <>
                <span class="config-tone" classList={{ [said().tone]: true }} aria-hidden="true" />
                {said().text}
              </>
            );
          }}
        </Show>
      </p>
      <button type="button" class="strip-button quiet" aria-expanded={showing()} onClick={() => setShowing(!showing())}>
        {showing() ? "Hide what it's given" : "What it's given"}
      </button>
      <Show when={showing()}>
        <textarea
          class="config-text"
          rows={10}
          aria-label="What the hook is given"
          spellcheck={false}
          value={input()}
          onInput={(e) => setChanged(e.currentTarget.value)}
        />
      </Show>
    </section>
  );
}
