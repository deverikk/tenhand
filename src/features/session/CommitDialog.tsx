import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { exitDialog } from "../../ui/motion";
import "../../ui/Confirm.css";
import {
  commitTitle,
  hookLookedText,
  joinMessage,
  partAction,
  partTitle,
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
  tickedKeys,
  withTicks,
  type Choice,
  type PendingFile,
} from "./commitFiles";
import {
  behindText,
  canPick,
  foundParts,
  going,
  isPartial,
  lookAgain,
  movedFiles,
  partsToCommit,
  splitChange,
  withChange,
  type Change,
  type FileParts,
} from "./commitParts";
import { Box, CommitFileList } from "./CommitFileList";
import { clockTime } from "./checkpoints";
import { fileName, isGenerated } from "./review";
import "./CommitDialog.css";

const LOOK_AGAIN_MS = 2500;

type Draft =
  | { state: "none" }
  | { state: "drafting"; files: string[]; keys: string[] }
  | { state: "drafted"; files: string[]; keys: string[] }
  | { state: "failed"; reason: string }
  | { state: "own" };

export function CommitDialog(props: {
  path: string;
  /** Left out in a project the session has no checkpoints of. */
  sessionId?: string;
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
  const [open, setOpen] = createSignal<ReadonlySet<string>>(new Set());
  const [never, setNever] = createSignal<ReadonlySet<string>>(new Set());
  const [subject, setSubject] = createSignal("");
  const [details, setDetails] = createSignal("");
  const [draft, setDraft] = createSignal<Draft>({ state: "none" });
  const [committing, setCommitting] = createSignal(false);
  const [error, setError] = createSignal("");
  const [hook, setHook] = createSignal<{ output: string; leftIn: string[] } | null>(null);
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

  const needsParts = (file: PendingFile) => {
    const picks = choice()?.parts.get(file.path);
    return isPartial(picks) || (open().has(file.path) && (canPick(file) || !!picks));
  };
  const readParts = async (path: string) => {
    const found = await executeCommand<FileParts | null>("project.uncommittedParts", {
      path: props.path,
      file: path,
    }).catch(() => undefined);
    if (gone) return;
    setChoice((now) => {
      if (!now || (found === undefined && now.parts.has(path))) return now;
      return foundParts(now, path, found ?? null);
    });
  };
  const show = (path: string, on: boolean) => {
    const next = new Set(open());
    if (on) next.add(path);
    else next.delete(path);
    setOpen(next);
    const file = choice()?.files.find((one) => one.path === path);
    if (on && file && needsParts(file)) void readParts(path);
  };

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
      await Promise.all(
        choice()!
          .files.filter(needsParts)
          .map((file) => readParts(file.path)),
      );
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
    const request: Draft = { state: "drafting", files: tickedPaths(), keys: tickedKeys(now) };
    setDraft(request);
    try {
      const message = await executeCommand<string>("project.draftCommitMessage", {
        path: props.path,
        files: pathsToCommit(now),
        parts: partsToCommit(now),
      });
      if (gone || draft() !== request) return;
      const drafted = splitMessage(message);
      setSubject(drafted.subject);
      setDetails(drafted.details);
      setDraft({ ...request, state: "drafted" });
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

  const pick = (path: string, change: Change, on: boolean) =>
    setChoice((now) => now && withChange(now, path, change, on));
  const splitUp = (path: string, change: Change) => setChoice((now) => now && splitChange(now, path, change));
  const partly = createMemo(() => {
    const now = choice() && going(choice()!);
    return now?.changes ? now : null;
  });
  const moved = createMemo(() => (choice() ? movedFiles(choice()!) : []));

  const count = () => ticked().length;
  const problem = () => error() || (choice() && !choice()!.files.length ? "Everything here is already committed." : "");
  const canCommit = () => !!subject().trim() && (count() > 0 || !!amending()) && !moved().length && !committing();
  const action = () => {
    if (amending()) return "Update commit";
    return partly() ? partAction(partly()!) : count() ? commitTitle(count()) : "Commit";
  };
  const title = () => {
    if (amending()) return "Update the last commit";
    return partly() ? partTitle(partly()!) : commitTitle(count());
  };
  const unviewed = () =>
    ticked().filter((file) => !props.viewed.has(file.path) && !isGenerated({ ...file, similarity: null })).length;

  const commit = async () => {
    const now = choice();
    if (!now || !canCommit()) return;
    const files = count();
    const some = partly() ?? undefined;
    const before = amending() ? last()?.sha : undefined;
    setCommitting(true);
    setError("");
    setHook(null);
    try {
      const outcome = await executeCommand<CommitOutcome>("project.commit", {
        path: props.path,
        files: pathsToCommit(now),
        parts: partsToCommit(now),
        message: joinMessage(subject(), details()),
        amend: before,
      });
      if (outcome.state === "hookStopped") {
        setHook({ output: outcome.output, leftIn: some?.leftIn ?? [] });
        return;
      }
      if (outcome.state === "moved") {
        await readParts(outcome.file);
        if (!moved().length)
          setError(`${fileName(outcome.file)} changed just now, so nothing was committed. Try again.`);
        return;
      }
      gone = true;
      props.onCommitted({
        sha: outcome.sha,
        count: files,
        left: outcome.left,
        path: props.path,
        before,
        partly: some,
        hookAdded: outcome.hookAdded,
      });
      returnTo?.focus();
    } catch (reason) {
      setError(String(reason));
      void look();
    } finally {
      setCommitting(false);
    }
  };

  createEffect(
    on(hook, (stopped) => {
      if (!stopped || !hookOutput) return;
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
    return shown.state === "drafted" && !!choice() && !sameFiles(shown.keys, tickedKeys(choice()!));
  };
  const draftNote = () => {
    const shown = draft();
    if (shown.state === "drafting") return "Claude is drafting from what is ticked";
    if (shown.state === "drafted") {
      if (!draftedForOthers()) return "Drafted by Claude from what is ticked";
      return sameFiles(shown.files, tickedPaths())
        ? "Drafted before you picked other changes"
        : draftedText(shown.files.length, count());
    }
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
      <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div class="confirm commit-dialog" role="dialog" aria-modal="true" aria-labelledby="commit-title" ref={dialog}>
          <div class="commit-head">
            <h2 id="commit-title">{title()}</h2>
            <span class="commit-behind" role="status">
              {partly() ? behindText(partly()!.left) : ""}
            </span>
          </div>
          <div class="commit-fields">
            <Show when={choice()?.files.length ? choice() : null}>
              {(now) => (
                <div class="commit-choose">
                  <CommitFileList
                    path={props.path}
                    choice={now()}
                    never={never()}
                    open={open()}
                    onTick={tick}
                    onOpen={show}
                    onPick={pick}
                    onSplit={splitUp}
                  />
                  <Show when={moved().length}>
                    <div class="commit-moved" role="alert">
                      <span class="commit-diamond" />
                      <span>
                        <b>These changes don't fit any more</b>
                        <small>
                          {moved().length === 1 ? fileName(moved()[0]) : `${moved().length} files`} changed while you
                          were choosing
                        </small>
                      </span>
                      <button
                        type="button"
                        class="commit-small"
                        onClick={() => {
                          setChoice((before) => before && lookAgain(before));
                          dialog.querySelector<HTMLElement>("[data-row][tabindex='0']")?.focus();
                        }}
                      >
                        Look again
                      </button>
                    </div>
                  </Show>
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
                <span>
                  {partly()
                    ? "For what is ticked"
                    : count() === 1
                      ? "For the ticked file"
                      : `For the ${count()} ticked files`}
                </span>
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
            <Show when={hook()}>
              {(stopped) => (
                <div class="commit-hook" role="alert">
                  <b>A git hook stopped this commit</b>
                  <Show when={stopped().output} fallback={<small>It didn't say why.</small>}>
                    <pre ref={hookOutput}>{stopped().output}</pre>
                  </Show>
                  <Show when={stopped().leftIn.length}>
                    <div class="commit-moved">
                      <span class="commit-diamond" />
                      <span>
                        <b>{hookLookedText(stopped().leftIn).title}</b>
                        <small>{hookLookedText(stopped().leftIn).body}</small>
                      </span>
                    </div>
                  </Show>
                  <Show when={props.onFix}>
                    {(fix) => (
                      <button type="button" class="commit-small" onClick={() => fix()(stopped().output)}>
                        Fix with agent
                      </button>
                    )}
                  </Show>
                </div>
              )}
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
              <Show when={partly()}>
                <span class="commit-unviewed">Checks run on the whole file on disk.</span>
              </Show>
              <Show when={unviewedNote(unviewed())}>{(note) => <span class="commit-unviewed">{note()}</span>}</Show>
            </span>
            <button type="button" class="confirm-cancel" onClick={close}>
              Cancel
            </button>
            <button type="button" class="confirm-action" disabled={!canCommit()} onClick={() => void commit()}>
              <Show when={!committing()} fallback="Committing">
                {hook() ? "Try again" : action()}
              </Show>
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
