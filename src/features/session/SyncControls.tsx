import { invoke } from "@tauri-apps/api/core";
import { createEffect, createResource, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import { events, executeCommand } from "../../core";
import { offerCommands } from "./sideCommands";
import { Spinner } from "../../ui/Spinner";
import { Strip } from "../../ui/Strip";
import { resolvePrompt } from "./merge";
import { isWithin } from "./paths";
import { runs } from "./runs";
import { sessionPulls } from "./sessionPulls";
import { SessionMenu, type MenuAction } from "./SessionMenu";
import {
  broughtText,
  nextStep,
  standing,
  stepDoing,
  stepLabel,
  troubleOf,
  updateLabel,
  type Brought,
  type SyncError,
  type SyncState,
  type SyncStep,
  type Trouble,
} from "./sync";
import "./SyncControls.css";

const LOOK_EVERY_MS = 5 * 60_000;
const WAITS = "Claude is working in this folder";

type Note = (Trouble & { step: SyncStep; clash?: { from: string; files: string[] } }) | { brought: Brought };

export function createSync(at: { sessionId: string; path: () => string; onAsk(prompt: string): void }) {
  const [state, { refetch }] = createResource(at.path, (path) =>
    invoke<SyncState | null>("sync_state", { path }).catch(() => null),
  );
  const [doing, setDoing] = createSignal<SyncStep | null>(null);
  const [note, setNote] = createSignal<Note | null>(null);
  const working = () =>
    runs.running(at.sessionId) ||
    runs.ids().some((id) => runs.running(id) && isWithin(runs.get(id)?.workingIn ?? "", at.path()));

  const lookQuietly = async () => {
    const path = at.path();
    if (!path || document.hidden) return;
    if (state.latest?.remote) await invoke("sync_look", { path, now: false }).catch(() => {});
    if (path === at.path() && !doing()) void refetch();
  };

  const steps: Record<SyncStep, (path: string) => Promise<Brought | void>> = {
    push: (path) => invoke<void>("sync_push", { path }),
    pull: (path) => invoke<Brought>("sync_pull", { path }),
    pullPush: async (path) => {
      const brought = await invoke<Brought>("sync_pull", { path });
      setNote({ brought });
      await invoke<void>("sync_push", { path });
    },
    update: (path) => invoke<Brought>("sync_update", { path }),
    look: (path) => invoke<void>("sync_look", { path, now: true }),
  };

  const run = async (step: SyncStep) => {
    const now = state.latest;
    const path = at.path();
    if (!now || doing() || (changesFiles(step) && working())) return;
    setDoing(step);
    setNote(null);
    try {
      const brought = await steps[step](path);
      if (brought) setNote({ brought });
    } catch (error) {
      const found = error as SyncError;
      setNote({ ...troubleOf(error, step, now), step, clash: found?.kind === "conflicts" ? found : undefined });
    } finally {
      await refetch();
      setDoing(null);
    }
  };

  const undo = async (brought: Brought) => {
    try {
      await invoke("sync_undo", { path: at.path(), brought });
      setNote(null);
    } catch (error) {
      setNote({ title: "Couldn't undo it", body: String(error), step: "update" });
    }
    void refetch();
  };

  const ask = (clash: { from: string; files: string[] }) => {
    const now = state.latest;
    if (!now) return;
    setNote(null);
    at.onAsk(resolvePrompt({ target: clash.from, branch: now.branch, conflicts: clash.files }));
  };

  const pullHeads = () =>
    sessionPulls
      .of(at.sessionId)
      .map(({ number, mark }) => `${number} ${mark?.state} ${mark?.head}`)
      .join();
  createEffect(on(pullHeads, () => void refetch(), { defer: true }));

  onMount(() => {
    void lookQuietly();
    const timer = setInterval(() => void lookQuietly(), LOOK_EVERY_MS);
    const onFocus = () => void lookQuietly();
    addEventListener("focus", onFocus);
    const sub = events.on("sidecar.event", ({ payload: event }) => {
      if (event.type === "session.ended" && !doing()) void refetch();
    });
    onCleanup(() => {
      clearInterval(timer);
      removeEventListener("focus", onFocus);
      sub.dispose();
    });
  });

  const offReason = (step: SyncStep) => {
    const now = state.latest;
    if (doing()) return `${stepDoing[doing()!]} now`;
    if (step !== "update" && !now?.remote) return "This project has no remote";
    if (step === "pull" && !now?.pushed) return "This branch isn't pushed yet";
    if (step === "pull" && !now?.toPull) return "Nothing new to pull";
    if (step === "push" && now?.merged) return "This branch is already merged";
    if (step === "push" && now?.pushed && !now.toPush) return "Nothing to push";
    if (step === "update" && !now?.main) return "This is the main branch";
    if (step === "update" && !now?.behindMain) return `Nothing new in ${now?.main}`;
    return changesFiles(step) && working() ? WAITS : undefined;
  };

  offerCommands(
    at.sessionId,
    (["push", "pull", "update"] as const).map((step) => ({
      id: `session.current.${step}`,
      title: { push: "Push this branch", pull: "Pull this branch", update: "Update this branch from main" }[step],
      category: "Session",
      palette: true,
      enabled: () => !!state.latest && !offReason(step),
      run: () => run(step),
    })),
  );

  return {
    state: () => state.latest ?? null,
    doing,
    note,
    setNote,
    run,
    undo,
    ask,
    offReason,
    sessionId: at.sessionId,
  };
}

const changesFiles = (step: SyncStep) => step === "pull" || step === "pullPush" || step === "update";

export type Sync = ReturnType<typeof createSync>;

/** How the branch stands against its remote, the step that helps, and all of them in a menu. */
export function SyncControls(props: { sync: Sync; showBranch: boolean }) {
  let more!: HTMLButtonElement;
  const [menuAt, setMenuAt] = createSignal<{ x: number; y: number } | null>(null);
  const { sync } = props;

  const actions = (state: SyncState): MenuAction[] => {
    const item = (step: SyncStep, label: string, separated = false): MenuAction => ({
      label,
      separated,
      disabledReason: sync.offReason(step),
      run: () => void sync.run(step),
    });
    return [
      ...(state.remote
        ? [
            item("push", state.toPush ? `Push, ${state.toPush} to go` : "Push"),
            item("pull", state.toPull ? `Pull, ${state.toPull} new` : "Pull"),
            item("look", `Check ${state.remote} now`),
          ]
        : []),
      ...(state.main ? [item("update", updateLabel(state), !!state.remote)] : []),
    ];
  };

  return (
    <Show when={sync.state()}>
      {(state) => (
        <>
          <Show when={props.showBranch}>
            <span class="sync-branch" data-tip-cut data-tip={state().branch}>
              {state().branch}
            </span>
          </Show>
          <Show when={sync.doing()}>
            {(step) => (
              <span class="sync-text doing" role="status">
                <Spinner />
                {stepDoing[step()]}
              </span>
            )}
          </Show>
          <Show when={!sync.doing()}>
            <Show when={standing(state())}>{(text) => <span class="sync-text">{text()}</span>}</Show>
            <Show when={nextStep(state())}>
              {(step) => (
                <button
                  type="button"
                  class="sync-button"
                  aria-disabled={sync.offReason(step()) ? "true" : undefined}
                  data-tip={sync.offReason(step())}
                  onClick={() => void sync.run(step())}
                >
                  {stepLabel[step()]}
                </button>
              )}
            </Show>
          </Show>
          <Show when={actions(state()).length}>
            <button
              type="button"
              class="header-button"
              ref={more}
              aria-label="Git actions"
              data-tip="Git actions"
              aria-haspopup="menu"
              aria-expanded={!!menuAt()}
              onClick={() => {
                const box = more.getBoundingClientRect();
                setMenuAt(menuAt() ? null : { x: box.right - 240, y: box.bottom + 6 });
              }}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4.5 6.5 8 10l3.5-3.5" />
              </svg>
            </button>
          </Show>
          <Show when={menuAt()}>
            {(at) => (
              <SessionMenu
                label="Git actions"
                at={at()}
                trigger={more}
                actions={actions(state())}
                onClose={(refocus) => {
                  setMenuAt(null);
                  if (refocus) more.focus();
                }}
              />
            )}
          </Show>
        </>
      )}
    </Show>
  );
}

/** What came of the last step, until it's solved or dismissed. */
export function SyncNote(props: { sync: Sync }) {
  const { sync } = props;
  const [details, setDetails] = createSignal(false);
  const trouble = () => {
    const note = sync.note();
    return note && !("brought" in note) ? note : null;
  };
  const brought = () => {
    const note = sync.note();
    return note && "brought" in note ? note.brought : null;
  };
  const dismiss = () => {
    setDetails(false);
    sync.setNote(null);
  };

  return (
    <Show when={sync.note()}>
      <div class="sync-note">
        <Show when={brought()}>
          {(done) => (
            <Strip title={broughtText(done()).title} body={broughtText(done()).body} onDismiss={dismiss}>
              <Show when={done().commits}>
                <button
                  type="button"
                  class="strip-button"
                  disabled={!!sync.doing()}
                  onClick={() => void sync.undo(done())}
                >
                  Undo
                </button>
              </Show>
            </Strip>
          )}
        </Show>
        <Show when={trouble()}>
          {(found) => (
            <Strip
              failed
              title={found().title}
              body={details() ? <span class="sync-details">{found().details}</span> : found().body}
              onDismiss={dismiss}
            >
              <Show when={found().details && !details()}>
                <button type="button" class="strip-button quiet" onClick={() => setDetails(true)}>
                  Show details
                </button>
              </Show>
              <Show when={found().fix === "pullPush"}>
                <button type="button" class="strip-button" onClick={() => void sync.run("pullPush")}>
                  Pull, then push
                </button>
              </Show>
              <Show when={found().fix === "again"}>
                <button type="button" class="strip-button" onClick={() => void sync.run(found().step)}>
                  Try again
                </button>
              </Show>
              <Show when={found().fix === "review"}>
                <button
                  type="button"
                  class="strip-button"
                  onClick={() => void executeCommand("session.review", { sessionId: sync.sessionId })}
                >
                  Review changes
                </button>
              </Show>
              <Show when={found().clash}>
                {(clash) => (
                  <button type="button" class="strip-button" onClick={() => sync.ask(clash())}>
                    Ask Claude
                  </button>
                )}
              </Show>
            </Strip>
          )}
        </Show>
      </div>
    </Show>
  );
}
