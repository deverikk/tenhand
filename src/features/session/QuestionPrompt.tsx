import { createSignal, createUniqueId, For, Index, onCleanup, onMount, Show } from "solid-js";
import {
  answerCount,
  isAnswered,
  newAnswer,
  pick,
  typeOwn,
  type Answer,
  type Question,
  type QuestionOption,
} from "./questions";
import "./QuestionPrompt.css";

// Half-made answers outlive the card, so switching sessions or a stopped run doesn't lose them.
const unfinished = new Map<string, Answer[]>();

const CheckMark = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
);

export function OptionText(props: { option: QuestionOption }) {
  return (
    <span class="question-option-text">
      <b>
        {props.option.name}
        <Show when={props.option.recommended}>
          <span class="question-tag">Recommended</span>
        </Show>
      </b>
      <Show when={props.option.description}>
        <span>{props.option.description}</span>
      </Show>
    </span>
  );
}

export function QuestionPrompt(props: {
  requestId: string;
  questions: Question[];
  queued: number;
  answering: boolean;
  /** The run that asked has ended, so the answer goes in the message box instead. */
  late?: boolean;
  onAnswer(answers: Answer[]): void;
  onLeave(): void;
}) {
  const id = createUniqueId();
  let card!: HTMLDivElement;
  let options: HTMLDivElement | undefined;
  let sent = false;

  const [answers, setAnswers] = createSignal(unfinished.get(props.requestId) ?? props.questions.map(newAnswer));
  const [at, setAt] = createSignal(0);
  const [focused, setFocused] = createSignal<number | null>(null);

  const question = () => props.questions[at()];
  const answer = () => answers()[at()];
  const several = () => props.questions.length > 1;
  const settled = (index: number) => answers()[index].confirmed && isAnswered(answers()[index]);
  const nextOpen = () => {
    const count = props.questions.length;
    for (let step = 1; step < count; step++) {
      const index = (at() + step) % count;
      if (!settled(index)) return index;
    }
    return null;
  };
  const current = () => focused() ?? answer().picked[0] ?? 0;
  const preview = () => question().options[current()]?.preview;
  const note = () => {
    if (props.late) return "Your answer goes in the message box";
    return question().multiSelect ? "Pick any that apply" : "Claude is waiting for your answer";
  };
  const count = () => {
    if (several()) return `${at() + 1} of ${props.questions.length}`;
    return props.queued > 1 ? `1 of ${props.queued}` : "";
  };
  const sendLabel = () => {
    if (nextOpen() !== null) return "Next";
    if (several()) return "Answer all";
    const picked = answerCount(answer());
    return question().multiSelect && picked > 0 ? `Answer with ${picked}` : "Answer";
  };

  const change = (next: Answer) => {
    sent = false;
    setAnswers((all) => all.map((existing, index) => (index === at() ? next : existing)));
  };
  const focusOption = (index: number) => options?.querySelectorAll("button")[index]?.focus();
  const show = (index: number) => {
    setAt(index);
    setFocused(null);
    queueMicrotask(() => (options ? focusOption(answer().picked[0] ?? 0) : card.focus()));
  };
  const choose = (index: number) => {
    if (props.answering || !question().options[index]) return;
    change(pick(question(), answer(), index));
    focusOption(index);
  };
  const submit = () => {
    if (props.answering || !isAnswered(answer())) return;
    const next = nextOpen();
    change({ ...answer(), confirmed: true });
    if (next !== null) return show(next);
    props.onAnswer(answers());
    sent = true;
  };
  const letClaudeDecide = () => {
    if (props.answering) return;
    change({ picked: [], own: "", decided: true, confirmed: false });
    submit();
  };

  const move = (step: number) => {
    const total = question().options.length;
    if (!total) return;
    const next = (current() + step + total) % total;
    if (question().multiSelect) focusOption(next);
    else choose(next);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
    const target = e.target as HTMLElement;
    const typing = target instanceof HTMLInputElement;
    const onOption = !!options?.contains(target);
    if (e.key === "Escape") props.onLeave();
    else if (e.key === "Enter" && (typing || onOption || target === card)) submit();
    else if (!typing && /^[1-9]$/.test(e.key)) choose(Number(e.key) - 1);
    else if (!typing && e.key === "ArrowDown") move(1);
    else if (!typing && e.key === "ArrowUp") move(-1);
    else return;
    e.preventDefault();
  };

  onMount(() => {
    // Don't pull focus out of a draft the user is typing; Enter there must never answer.
    const active = document.activeElement;
    if (props.late || !(active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement)) show(at());
  });
  onCleanup(() => {
    if (sent) unfinished.delete(props.requestId);
    else unfinished.set(props.requestId, answers());
  });

  return (
    <div
      ref={card}
      class="permission question"
      role="group"
      aria-label={`Question from Claude: ${question().question}`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div class="permission-head">
        <span class="permission-icon">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 3h10a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H8l-3 2.5v-2.5H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
            <path d="M6.6 6a1.5 1.5 0 1 1 2 1.6c-.4.2-.6.4-.6.9M8 9.9h.01" />
          </svg>
        </span>
        <div class="permission-text">
          <h2 class="permission-title" id={`${id}-title`} aria-live="polite">
            {question().question}
          </h2>
          <p class="permission-note">{note()}</p>
        </div>
        <Show when={count()}>
          <span class="permission-count">{count()}</span>
        </Show>
      </div>
      <Show when={several()}>
        <div class="question-steps">
          <For each={props.questions}>
            {(item, index) => (
              <button
                type="button"
                class="question-step"
                aria-current={index() === at() ? "step" : undefined}
                aria-label={settled(index()) ? `${item.header}, answered` : item.header}
                onClick={() => show(index())}
              >
                <Show when={settled(index())}>
                  <CheckMark />
                </Show>
                {item.header}
              </button>
            )}
          </For>
        </div>
      </Show>
      <Show when={question().options.length}>
        <div
          ref={options}
          class="question-options"
          role={question().multiSelect ? "group" : "radiogroup"}
          aria-labelledby={`${id}-title`}
        >
          <Index each={question().options}>
            {(option, index) => {
              const on = () => answer().picked.includes(index);
              return (
                <button
                  type="button"
                  class="question-option"
                  role={question().multiSelect ? "checkbox" : "radio"}
                  aria-checked={on()}
                  tabIndex={index === current() ? 0 : -1}
                  disabled={props.answering}
                  onFocus={() => setFocused(index)}
                  onClick={() => choose(index)}
                >
                  <span class={question().multiSelect ? "question-box" : "question-radio"} aria-hidden="true">
                    <Show when={question().multiSelect && on()}>
                      <CheckMark />
                    </Show>
                  </span>
                  <OptionText option={option()} />
                  <kbd aria-hidden="true">{index + 1}</kbd>
                </button>
              );
            }}
          </Index>
        </div>
      </Show>
      <Show when={preview()}>{(text) => <pre class="permission-preview question-preview">{text()}</pre>}</Show>
      <input
        class="question-own"
        aria-label="Your own answer"
        placeholder={question().options.length ? "Or type your own answer" : "Type your answer"}
        value={answer().own}
        disabled={props.answering}
        onInput={(e) => change(typeOwn(question(), answer(), e.currentTarget.value))}
      />
      <div class="permission-actions">
        <div class="permission-tools">
          <Show when={at() > 0}>
            <button type="button" class="permission-link" disabled={props.answering} onClick={() => show(at() - 1)}>
              Back
            </button>
          </Show>
          <button type="button" class="permission-link" disabled={props.answering} onClick={letClaudeDecide}>
            Let Claude decide
          </button>
        </div>
        <button
          type="button"
          class="permission-allow"
          disabled={props.answering || !isAnswered(answer())}
          onClick={submit}
        >
          {sendLabel()}
        </button>
      </div>
    </div>
  );
}
