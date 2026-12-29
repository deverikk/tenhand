import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { CheckIcon, EmptyState } from "../../ui/EmptyState";
import { Spinner } from "../../ui/Spinner";
import { createTicking } from "../../ui/ticking";
import {
  decidedText,
  foundNothing,
  leftOutTexts,
  leftToDecide,
  nothingText,
  progressText,
  reviewModel,
  unreadText,
  unreadTitle,
  waitsUntil,
  type ClaudeReviewState,
  type Finding,
  type Placed,
  type ReviewOutcome,
  type RunningReview,
} from "./findings";
import type { ReviewComment } from "./comments";
import { createModelList } from "./modelList";
import { fileName, filesText } from "./review";
import { formatCost } from "./usage";
import { stopwatch } from "./waits";
import "./ReviewComments.css";
import "./Rewind.css";
import "./ClaudeReview.css";

export interface FindingActions {
  accept(finding: Finding): void;
  dismiss(finding: Finding): void;
  reopen(finding: Finding): void;
  show?(finding: Finding): void;
}

const lineText = (finding: Finding, placed: Placed) => `${fileName(finding.file)}:${placed.line}`;

const ChangedTag = () => (
  <span class="comment-tag">
    <svg class="comment-check" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3l5.5 10h-11zM8 7v2.5M8 11.3h.01" />
    </svg>
    The line has changed
  </span>
);

const Decide = (props: { finding: Finding; actions: FindingActions; busy: boolean }) => (
  <>
    <button
      type="button"
      class="comment-button"
      disabled={props.busy}
      aria-label={`Accept: ${props.finding.title}`}
      onClick={() => props.actions.accept(props.finding)}
    >
      Accept
    </button>
    <button
      type="button"
      class="comment-button quiet"
      disabled={props.busy}
      aria-label={`Dismiss: ${props.finding.title}`}
      onClick={() => props.actions.dismiss(props.finding)}
    >
      Dismiss
    </button>
  </>
);

export function InlineFinding(props: { finding: Finding; placed: Placed; busy: boolean; actions: FindingActions }) {
  return (
    <article class="comment-card">
      <header class="comment-head">
        <span class="comment-avatar agent" aria-hidden="true">
          C
        </span>
        <b>Claude</b>
        <span>{lineText(props.finding, props.placed)}</span>
        <span class="comment-gap" />
        <Show when={props.placed.changed}>
          <ChangedTag />
        </Show>
      </header>
      <p class="comment-body">{props.finding.title}</p>
      <p class="comment-body muted">{props.finding.detail}</p>
      <div class="claude-acts">
        <Decide finding={props.finding} actions={props.actions} busy={props.busy} />
      </div>
    </article>
  );
}

function FindingCard(props: {
  finding: Finding;
  placed: Placed;
  decided: { text: string; undo: boolean };
  busy: boolean;
  actions: FindingActions;
}) {
  return (
    <li class="claude-card" classList={{ dismissed: props.finding.status === "dismissed" }}>
      <b>{props.finding.title}</b>
      <span class="claude-place">
        <span class="claude-line" data-tip-cut data-tip={props.finding.file}>
          {lineText(props.finding, props.placed)}
        </span>
        <Show when={props.placed.changed && props.finding.status === "open"}>
          <ChangedTag />
        </Show>
      </span>
      <Show
        when={props.finding.status === "open"}
        fallback={
          <div class="claude-decided">
            <span>{props.decided.text}</span>
            <Show when={props.decided.undo}>
              <button
                type="button"
                class="comment-button quiet"
                disabled={props.busy}
                aria-label={`Undo: ${props.finding.title}`}
                onClick={() => props.actions.reopen(props.finding)}
              >
                Undo
              </button>
            </Show>
          </div>
        }
      >
        <p>{props.finding.detail}</p>
        <div class="claude-acts">
          <Decide finding={props.finding} actions={props.actions} busy={props.busy} />
          <Show when={props.actions.show}>
            {(show) => (
              <button type="button" class="comment-button quiet" onClick={() => show()(props.finding)}>
                Show in the code
              </button>
            )}
          </Show>
        </div>
      </Show>
    </li>
  );
}

function Reading(props: { running: RunningReview; findings: readonly Finding[]; stopping: boolean; onStop(): void }) {
  const now = createTicking();
  const found = () => props.findings.filter((finding) => finding.status === "open");
  const inFile = (file: string) => found().filter((finding) => finding.file === file).length;
  return (
    <div class="claude-reading">
      <div class="claude-now">
        <Spinner />
        <b role="status">{props.stopping ? "Stopping" : "Claude is reviewing"}</b>
        <span class="claude-time">{stopwatch(now() - props.running.startedAt)}</span>
        <button type="button" class="comment-button quiet" disabled={props.stopping} onClick={() => props.onStop()}>
          Stop
        </button>
      </div>
      <span class="claude-note">
        {progressText(props.running, found().length)}
        <Show when={props.running.usd}>{(usd) => ` · ${formatCost(usd())}`}</Show>
      </span>
      <ul class="claude-files">
        <For each={props.running.files}>
          {(file) => (
            <li>
              <span class="claude-mark" aria-hidden="true">
                <Show when={props.running.done.includes(file)}>
                  <CheckIcon />
                </Show>
                <Show when={props.running.reading === file}>
                  <Spinner />
                </Show>
              </span>
              <span class="claude-file" data-tip-cut data-tip={file}>
                {fileName(file)}
              </span>
              <Show when={inFile(file)}>{(count) => <span class="claude-note">{count()}</span>}</Show>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}

function Ended(props: { outcome: ReviewOutcome; offReason?: string; onContinue(files: string[]): void }) {
  const now = createTicking(30_000);
  const early = () => props.outcome.unread.length > 0 || props.outcome.reason !== "completed";
  const offReason = () => (waitsUntil(props.outcome, now()) ? "Your plan limit hasn't reset yet" : props.offReason);
  return (
    <>
      <Show when={early()}>
        <div class="claude-ended">
          <b>{unreadTitle(props.outcome)}</b>
          <span class="claude-note">{unreadText(props.outcome, now())}</span>
          <Show when={props.outcome.unread.length}>
            <ul class="claude-files">
              <For each={props.outcome.unread}>
                {(file) => (
                  <li>
                    <span class="claude-file" data-tip-cut data-tip={file}>
                      {fileName(file)}
                    </span>
                  </li>
                )}
              </For>
            </ul>
            <button
              type="button"
              class="comment-button"
              disabled={!!offReason()}
              data-tip={offReason()}
              onClick={() => props.onContinue(props.outcome.unread)}
            >
              {props.outcome.done.length ? "Review the rest" : "Try again"}
            </button>
          </Show>
        </div>
      </Show>
      <For each={leftOutTexts(props.outcome)}>{(text) => <p class="claude-note">{text}</p>}</For>
    </>
  );
}

export function ClaudeReviewPanel(props: {
  state: ClaudeReviewState;
  placed(finding: Finding): Placed;
  comments?: readonly ReviewComment[];
  /** What became of a comment, where it isn't one of a session's. */
  decided?(finding: Finding): { text: string; undo: boolean };
  busy: boolean;
  stopping: boolean;
  offReason?: string;
  actions: FindingActions;
  canShow(finding: Finding): boolean;
  onStop(): void;
  onContinue(files: string[]): void;
  onClose(): void;
}) {
  const summary = () => props.state.running?.summary ?? props.state.outcome?.summary;
  return (
    <aside class="claude-review" aria-label="Claude's review">
      <header>
        <b>Claude's review</b>
        <span class="claude-note" role="status">
          {leftToDecide(props.state.findings)}
        </span>
        <span class="comment-gap" />
        <Show when={!props.state.running}>
          <button
            type="button"
            class="checkpoints-close"
            aria-label="Close Claude's review"
            onClick={() => props.onClose()}
          >
            <svg class="claude-x" viewBox="0 0 16 16" aria-hidden="true">
              <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />
            </svg>
          </button>
        </Show>
      </header>
      <div class="claude-scroll">
        <Show when={props.state.running}>
          {(running) => (
            <Reading
              running={running()}
              findings={props.state.findings}
              stopping={props.stopping}
              onStop={props.onStop}
            />
          )}
        </Show>
        <Show when={summary()}>
          {(text) => (
            <div class="claude-sum">
              <p>{text().does}</p>
              <p>{text().start}</p>
            </div>
          )}
        </Show>
        <Show when={foundNothing(props.state) && props.state.outcome}>
          {(outcome) => (
            <EmptyState
              icon={<CheckIcon />}
              title="Claude found nothing to fix"
              body={nothingText(outcome().done.length)}
            />
          )}
        </Show>
        <Show when={props.state.findings.length}>
          <ul class="claude-list">
            <For each={props.state.findings.map((finding) => finding.id)}>
              {(id) => (
                <Show when={props.state.findings.find((finding) => finding.id === id)}>
                  {(finding) => (
                    <FindingCard
                      finding={finding()}
                      placed={props.placed(finding())}
                      decided={props.decided?.(finding()) ?? decidedText(finding(), props.comments ?? [])}
                      busy={props.busy}
                      actions={props.canShow(finding()) ? props.actions : { ...props.actions, show: undefined }}
                    />
                  )}
                </Show>
              )}
            </For>
          </ul>
        </Show>
        <Show when={!props.state.running && props.state.outcome}>
          {(outcome) => (
            <>
              <Ended outcome={outcome()} offReason={props.offReason} onContinue={props.onContinue} />
              <p class="claude-note">
                Read {filesText(outcome().done.length)}
                <Show when={outcome().usd}>{(usd) => ` · ${formatCost(usd())}`}</Show>
              </p>
            </>
          )}
        </Show>
      </div>
    </aside>
  );
}

const WIDTH = 340;

export function AskClaudeReview(props: {
  at: { x: number; y: number };
  all: string[];
  unviewed: string[];
  onBranch: boolean;
  /** Said instead of what holds for the session's own changes. */
  lead?: string;
  everything?: string;
  model: string | null;
  onClose(): void;
  onStart(files: string[], lookFor: string): void;
}) {
  let panel!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const models = createModelList();
  const [onlyUnviewed, setOnlyUnviewed] = createSignal(false);
  const [lookFor, setLookFor] = createSignal("");
  const someViewed = () => props.unviewed.length > 0 && props.unviewed.length < props.all.length;
  const choices = () => [
    {
      label: props.everything ?? (props.onBranch ? "Everything on this branch" : "Everything not committed yet"),
      files: props.all,
      unviewed: false,
    },
    ...(someViewed() ? [{ label: "Only what I haven't viewed", files: props.unviewed, unviewed: true }] : []),
  ];
  const start = () => {
    const files = someViewed() && onlyUnviewed() ? props.unviewed : props.all;
    if (files.length) props.onStart(files, lookFor().trim());
  };

  onMount(() => panel.focus());
  onCleanup(() => returnTo?.focus());

  return (
    <Portal>
      <div
        class="rewind-layer"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            props.onClose();
          } else if (e.key === "Enter" && e.ctrlKey) {
            e.preventDefault();
            start();
          }
        }}
      >
        <div class="rewind-scrim" onClick={() => props.onClose()} />
        <div
          ref={panel}
          class="rewind"
          role="dialog"
          aria-label="Ask Claude to review"
          tabindex="-1"
          style={{
            left: `${Math.max(8, Math.min(props.at.x, innerWidth - WIDTH - 8))}px`,
            top: `${props.at.y}px`,
            width: `${WIDTH}px`,
          }}
        >
          <h3>Ask Claude to review</h3>
          <p class="claude-lead">
            {props.lead ??
              "A fresh Claude reads the changes without having seen the chat. It only reads, and nothing is sent until you accept it."}
          </p>
          <div class="rewind-options" role="radiogroup" aria-label="What to review">
            <For each={choices()}>
              {(choice) => (
                <button
                  type="button"
                  role="radio"
                  class="rewind-option"
                  classList={{ on: onlyUnviewed() === choice.unviewed }}
                  aria-checked={onlyUnviewed() === choice.unviewed}
                  onClick={() => setOnlyUnviewed(choice.unviewed)}
                >
                  <span class="rewind-radio" aria-hidden="true" />
                  <span class="claude-choice">
                    <b>{choice.label}</b>
                    <span>{filesText(choice.files.length)}</span>
                  </span>
                </button>
              )}
            </For>
          </div>
          <label class="claude-look">
            <span>Look out for</span>
            <textarea
              rows={2}
              placeholder="For example: speed, or error messages"
              value={lookFor()}
              onInput={(e) => setLookFor(e.currentTarget.value)}
            />
          </label>
          <div class="rewind-foot">
            <span class="rewind-hint">Uses {reviewModel(models(), props.model)}. Counts toward your plan.</span>
            <button type="button" class="rewind-btn primary" disabled={!props.all.length} onClick={start}>
              Start
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
