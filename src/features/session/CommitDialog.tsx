import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import "../../ui/Confirm.css";
import {
  commitTitle,
  joinMessage,
  splitMessage,
  unviewedNote,
  type CommitOutcome,
  type Committed,
  type LastCommit,
  type Uncommitted,
} from "./commit";
import {
  draftedText,
  firstChoice,
  mayHoldSecrets,
  neverIncluded,
  nextChoice,
  pathsToCommit,
  sameFiles,
  setNeverIncluded,
  withTicks,
  type Choice,
} from "./commitFiles";
import { Box, CommitFileList } from "./CommitFileList";
import { clockTime } from "./checkpoints";
import { fileName, isGenerated } from "./review";
import "./CommitDialog.css";

const LOOK_AGAIN_MS = 2500;

type Draft =
  | { state: "none" }
  | { state: "drafting"; files: string[] }
  | { state: "drafted"; files: string[] }
  | { state: "failed"; reason: string }
  | { state: "own" };

export function CommitDialog(props: {
  path: string;
  sessionId: string;
  /** Files read in Review, by path. */
  viewed: ReadonlySet<string>;
  /** Starts with only these ticked. */
  only?: ReadonlySet<string>;
  working: boolean;
  onClose(): void;
  onCommitted(done: Committed): void;
  onFix?(output: string): void;
}) {
  let dialog!: HTMLDivElement;
  let subjectInput!: HTMLInputElement;
  let hookOutput: HTMLPreElement | undefined;
  const returnTo = document.activeElement as HTMLElement | null;
  const [branch, setBranch] = createSignal<string | null>(null);
  const [project, setProject] = createSignal("");
  const [choice, setChoice] = createSignal<Choice | null>(null);
  const [never, setNever] = createSignal<ReadonlySet<string>>(new Set());
  const [subject, setSubject] = createSignal("");
  const [details, setDetails] = createSignal("");
  const [draft, setDraft] = createSignal<Draft>({ state: "none" });
  const [committing, setCommitting] = createSignal(false);
  const [error, setError] = createSignal("");
  const [hook, setHook] = createSignal<string | null>(null);
  const [last, setLast] = createSignal<LastCommit | null>(null);
  /** What was in the message fields before the last commit's own message took their place. */
  const [amending, setAmending] = createSignal<{ subject: string; details: string; draft: Draft } | null>(null);
  let gone = false;
  let looking = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const ticked = createMemo(() => {
    const now = choice();
    return now ? now.files.filter((file) => now.ticked.has(file.path)) : [];
  });
  const tickedPaths = () => ticked().map((file) => file.path);

  const look = async () => {
    if (looking || gone) return;
    looking = true;
    clearTimeout(timer);
    try {
      const first = !choice();
      const found = await executeCommand<Uncommitted>("project.uncommittedFiles", {
        path: props.path,
        sessionId: first ? props.sessionId : undefined,
      });
      const newest = await executeCommand<LastCommit | null>("project.lastCommit", { path: props.path }).catch(
        () => null,
      );
      if (gone) return;
      if (amending() && newest?.sha !== last()?.sha) setAmend(false);
      setLast(newest);
      setBranch(found.branch);
      if (first) {
        setProject(found.project);
        setNever(neverIncluded(found.project));
        setChoice(firstChoice(found.files, never(), props.only));
        void askForDraft();
      } else {
        setChoice((now) => now && nextChoice(now, found.files));
      }
    } catch (reason) {
      if (!gone && !choice()) setError(String(reason));
    } finally {
      looking = false;
      if (!gone) timer = setTimeout(() => void look(), LOOK_AGAIN_MS);
    }
  };

  const askForDraft = async () => {
    const now = choice();
    if (!now?.ticked.size) return;
    const request: Draft = { state: "drafting", files: tickedPaths() };
    setDraft(request);
    try {
      const message = await executeCommand<string>("project.draftCommitMessage", {
        path: props.path,
        files: pathsToCommit(now),
      });
      if (gone || draft() !== request) return;
      const drafted = splitMessage(message);
      setSubject(drafted.subject);
      setDetails(drafted.details);
      setDraft({ state: "drafted", files: request.files });
      if (document.activeElement === subjectInput) subjectInput.select();
    } catch (reason) {
      if (!gone && draft() === request) setDraft({ state: "failed", reason: String(reason) });
    }
  };

  onMount(() => {
    subjectInput.focus();
    void look();
    const onFocus = () => void look();
    addEventListener("focus", onFocus);
    onCleanup(() => removeEventListener("focus", onFocus));
  });
  onCleanup(() => {
    gone = true;
    clearTimeout(timer);
  });

  const close = () => {
    gone = true;
    props.onClose();
    returnTo?.focus();
  };

  const typed = (set: (value: string) => void, value: string) => {
    setDraft({ state: "own" });
    set(value);
  };

  const setAmend = (on: boolean) => {
    const own = amending();
    const commit = last();
    if (on && !own && commit && !commit.closed) {
      const draftNow: Draft = draft().state === "drafting" ? { state: "none" } : draft();
      setAmending({ subject: subject(), details: details(), draft: draftNow });
      const message = splitMessage(commit.message);
      setSubject(message.subject);
      setDetails(message.details);
      setDraft({ state: "own" });
    } else if (!on && own) {
      setAmending(null);
      setSubject(own.subject);
      setDetails(own.details);
      setDraft(own.draft);
    }
  };

  const tick = (paths: string[], on: boolean) => setChoice((now) => now && withTicks(now, paths, on));

  const risky = createMemo(() => ticked().filter((file) => never().has(file.path) || mayHoldSecrets(file)));
  const riskyPaths = () => risky().map((file) => file.path);
  const allNever = () => risky().every((file) => never().has(file.path));
  const riskyText = () => {
    const [first, ...rest] = risky();
    const name = rest.length ? `${risky().length} ticked files` : fileName(first.path);
    if (allNever()) {
      return {
        title: `${name} ${rest.length ? "are" : "is"} on your never include list`,
        body: "Ticked for this commit only.",
      };
    }
    return { title: `${name} may hold passwords or keys`, body: "Once pushed, it's hard to take back." };
  };
  const neverInclude = (on: boolean) => {
    const paths = riskyPaths();
    setNever(setNeverIncluded(project(), paths, on));
    if (on) tick(paths, false);
  };

  const count = () => ticked().length;
  const problem = () => error() || (choice() && !choice()!.files.length ? "Everything here is already committed." : "");
  const canCommit = () => !!subject().trim() && (count() > 0 || !!amending()) && !committing();
  const action = () => (amending() ? "Update commit" : count() ? commitTitle(count()) : "Commit");
  const unviewed = () =>
    ticked().filter((file) => !props.viewed.has(file.path) && !isGenerated({ ...file, similarity: null })).length;

  const commit = async () => {
    const now = choice();
    if (!now || !canCommit()) return;
    const files = count();
    const before = amending() ? last()?.sha : undefined;
    setCommitting(true);
    setError("");
    setHook(null);
    try {
      const outcome = await executeCommand<CommitOutcome>("project.commit", {
        path: props.path,
        files: pathsToCommit(now),
        message: joinMessage(subject(), details()),
        amend: before,
      });
      if (outcome.state === "hookStopped") {
        setHook(outcome.output);
        return;
      }
      gone = true;
      props.onCommitted({ sha: outcome.sha, count: files, left: outcome.left, path: props.path, before });
      returnTo?.focus();
    } catch (reason) {
      setError(String(reason));
      void look();
    } finally {
      setCommitting(false);
    }
  };

  createEffect(
    on(hook, (output) => {
      if (!output || !hookOutput) return;
      hookOutput.scrollTop = hookOutput.scrollHeight;
      hookOutput.parentElement?.scrollIntoView({ block: "end" });
    }),
  );

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Enter" && e.ctrlKey) {
      e.preventDefault();
      void commit();
    } else if (e.key === "Tab") {
      const stops = [
        ...dialog.querySelectorAll<HTMLElement>(
          "input, textarea, button:not(:disabled), [data-row][tabindex='0'], .commit-changes",
        ),
      ];
      const index = stops.indexOf(document.activeElement as HTMLElement);
      const next = stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length];
      e.preventDefault();
      next?.focus();
    }
  };

  const draftedForOthers = () => {
    const shown = draft();
    return shown.state === "drafted" && !sameFiles(shown.files, tickedPaths());
  };
  const draftNote = () => {
    const shown = draft();
    if (shown.state === "drafting") return "Claude is drafting from the ticked files";
    if (shown.state === "drafted")
      return draftedForOthers() ? draftedText(shown.files.length, count()) : "Drafted by Claude from the ticked files";
    if (shown.state === "failed") return "Couldn't draft one, so write your own";
    return null;
  };
  const offer = () => {
    if (!count() || amending()) return null;
    if (draft().state === "none") return "Draft a message";
    return draftedForOthers() || draft().state === "failed" ? "Draft again" : null;
  };

  return (
    <Portal>
      <div class="confirm-layer" onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div class="confirm commit-dialog" role="dialog" aria-modal="true" aria-labelledby="commit-title" ref={dialog}>
          <h2 id="commit-title">{amending() ? "Update the last commit" : commitTitle(count())}</h2>
          <div class="commit-fields">
            <Show when={choice()?.files.length ? choice() : null}>
              {(now) => (
                <div class="commit-choose">
                  <CommitFileList path={props.path} choice={now()} never={never()} onTick={tick} />
                  <Show when={props.working}>
                    <div class="commit-working" role="status">
                      <Spinner />
                      Claude is still working here
                    </div>
                  </Show>
                  <Show when={risky().length}>
                    <div class="commit-risky" role="status">
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
                        <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
                      </svg>
                      <span>
                        <b>{riskyText().title}</b>
                        <small>{riskyText().body}</small>
                      </span>
                      <button type="button" class="commit-small" onClick={() => tick(riskyPaths(), false)}>
                        Leave {risky().length > 1 ? "them" : "it"} out
                      </button>
                      <button type="button" class="commit-small quiet" onClick={() => neverInclude(!allNever())}>
                        {allNever() ? "Take off the list" : "Never include"}
                      </button>
                    </div>
                  </Show>
                  <Show when={last()}>
                    {(commit) => (
                      <button
                        type="button"
                        class="commit-amend"
                        role="checkbox"
                        aria-checked={!!amending()}
                        disabled={!!commit().closed}
                        onClick={() => setAmend(!amending())}
                      >
                        <Box state={amending() ? "true" : "false"} />
                        <span>
                          Add to the last commit
                          <small>
                            {commit().closed ?? `${splitMessage(commit().message).subject}, ${clockTime(commit().at)}`}
                          </small>
                        </span>
                      </button>
                    )}
                  </Show>
                </div>
              )}
            </Show>
            <Show when={!choice() && !error()}>
              <div class="commit-working" role="status">
                <Spinner />
                Looking for changes
              </div>
            </Show>
            <label class="commit-field">
              <span class="commit-label">
                Message
                <Show when={draftNote()}>
                  {(note) => (
                    <span
                      class="commit-note"
                      data-tip={draft().state === "failed" ? (draft() as { reason: string }).reason : undefined}
                    >
                      <Show when={draft().state === "drafting"}>
                        <Spinner />
                      </Show>
                      {note()}
                    </span>
                  )}
                </Show>
              </span>
              <input
                ref={subjectInput}
                class="commit-input mono"
                value={subject()}
                placeholder={draft().state === "drafting" ? "" : "Summarize the change in one line"}
                spellcheck={false}
                onInput={(e) => typed(setSubject, e.currentTarget.value)}
              />
            </label>
            <Show when={offer()}>
              <div class="commit-offer">
                <button type="button" class="commit-small" onClick={() => void askForDraft()}>
                  {offer()}
                </button>
                <span>{count() === 1 ? "For the ticked file" : `For the ${count()} ticked files`}</span>
              </div>
            </Show>
            <label class="commit-field">
              <span class="commit-label">
                Details<span class="commit-note">Optional</span>
              </span>
              <textarea
                class="commit-input area"
                rows={2}
                value={details()}
                onInput={(e) => typed(setDetails, e.currentTarget.value)}
              />
            </label>
            <Show when={hook() !== null}>
              <div class="commit-hook" role="alert">
                <b>A git hook stopped this commit</b>
                <pre ref={hookOutput}>{hook()}</pre>
                <Show when={props.onFix}>
                  {(fix) => (
                    <button type="button" class="commit-small" onClick={() => fix()(hook() ?? "")}>
                      Fix with agent
                    </button>
                  )}
                </Show>
              </div>
            </Show>
          </div>
          <Show when={problem()}>
            <p class="commit-error" role="alert">
              {problem()}
            </p>
          </Show>
          <div class="confirm-foot commit-foot">
            <span class="commit-hint">
              <Show
                when={!choice()?.files.length || count()}
                fallback={amending() ? "Only the message changes." : "Tick at least one file."}
              >
                {branch() ? `${amending() ? "Stays on" : "Commits to"} ${branch()}. Not pushed.` : "Not pushed."}
              </Show>
              <Show when={unviewedNote(unviewed())}>{(note) => <span class="commit-unviewed">{note()}</span>}</Show>
            </span>
            <button type="button" class="confirm-cancel" onClick={close}>
              Cancel
            </button>
            <button type="button" class="confirm-action" disabled={!canCommit()} onClick={() => void commit()}>
              <Show when={!committing()} fallback="Committing">
                {hook() !== null ? "Try again" : action()}
              </Show>
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
