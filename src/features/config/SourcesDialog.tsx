import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import "../../ui/Confirm.css";
import { Spinner } from "../../ui/Spinner";
import { Strip } from "../../ui/Strip";
import { exitDialog } from "../../ui/motion";
import { trapFocus } from "./dialog";
import { checkedText, type Source } from "./plugins";
import { pluginStore as store } from "./pluginStore";

export function SourcesDialog(props: { onClose(): void }) {
  let dialog!: HTMLDivElement;
  let field!: HTMLInputElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [from, setFrom] = createSignal("");
  const [problem, setProblem] = createSignal("");
  const [added, setAdded] = createSignal("");
  const [removing, setRemoving] = createSignal<string | null>(null);
  const busy = () => store.working() !== null;

  onMount(() => field.focus());
  onCleanup(() => returnTo?.focus());

  const attempt = async (work: () => Promise<void>) => {
    setProblem("");
    setAdded("");
    try {
      await work();
    } catch (reason) {
      setProblem(String(reason));
    }
    if (!dialog.contains(document.activeElement)) dialog.focus();
  };
  const add = () => {
    if (!from().trim() || busy()) return;
    void attempt(async () => {
      const { source } = await store.addSource(from().trim());
      setFrom("");
      setAdded(source ?? "");
    });
  };
  const remove = (name: string) =>
    void attempt(async () => {
      await store.removeSource(name);
      setRemoving(null);
    });
  const goes = ({ plugins }: Source) =>
    plugins.length ? `Also removes ${plugins.join(", ")}, in every project.` : "None of your plugins come from it.";
  const about = (source: Source) => {
    if (store.unreachable()[source.name]) return "Can't be reached. What you have still works";
    if (source.broken) return "Its list can't be read";
    return [source.owner, checkedText(source.checked)].filter(Boolean).join(" · ");
  };

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={(e) => trapFocus(e, dialog, props.onClose)}>
        <div class="confirm-scrim" onPointerDown={() => props.onClose()} />
        <div
          class="confirm config-add"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sources-title"
          tabIndex={-1}
          ref={dialog}
        >
          <h2 id="sources-title">Sources</h2>
          <div class="config-dialog">
            <form
              class="config-source-add"
              onSubmit={(e) => {
                e.preventDefault();
                add();
              }}
            >
              <input
                type="text"
                class="config-input"
                aria-label="GitHub name or address"
                aria-describedby="sources-hint"
                placeholder="owner/name or an address"
                spellcheck={false}
                ref={field}
                value={from()}
                onInput={(e) => setFrom(e.currentTarget.value)}
              />
              <button type="submit" class="strip-button" disabled={!from().trim() || busy()}>
                Add
              </button>
            </form>
            <span class="config-hint" id="sources-hint">
              A source is a list of plugins someone keeps. Adding one installs nothing.
            </span>
            <Show when={problem()}>
              <Strip failed title="That didn't work" body={problem()} onDismiss={() => setProblem("")} />
            </Show>
            <ul class="config-sources">
              <For
                each={store.sources()}
                fallback={
                  <li class="config-hint">No sources yet. Anthropic's is anthropics/claude-plugins-official</li>
                }
              >
                {(source) => (
                  <li>
                    <span class="config-rule-text">
                      <b>{source.name}</b>
                      <span class="config-hint">
                        {removing() === source.name ? goes(source) : added() === source.name ? "Added" : about(source)}
                      </span>
                    </span>
                    <Show when={store.working() !== source.name} fallback={<Spinner />}>
                      <Show
                        when={removing() === source.name}
                        fallback={
                          <>
                            <button
                              type="button"
                              class="strip-button quiet"
                              aria-label={`Check ${source.name} now`}
                              disabled={busy()}
                              onClick={() => void attempt(() => store.check([source.name]))}
                            >
                              Check now
                            </button>
                            <button
                              type="button"
                              class="strip-button quiet"
                              aria-label={`Remove ${source.name}`}
                              disabled={busy()}
                              onClick={() => setRemoving(source.name)}
                            >
                              Remove…
                            </button>
                          </>
                        }
                      >
                        <button type="button" class="strip-button quiet" onClick={() => setRemoving(null)}>
                          Keep it
                        </button>
                        <button
                          type="button"
                          class="strip-button"
                          disabled={busy()}
                          onClick={() => remove(source.name)}
                        >
                          Remove
                        </button>
                      </Show>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </div>
          <div class="confirm-foot">
            <Show when={store.working() === ""}>
              <span class="config-busy" role="status">
                <Spinner /> Getting its list…
              </span>
            </Show>
            <button type="button" class="confirm-action" onClick={() => props.onClose()}>
              Done
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
