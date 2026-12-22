import { createMemo, For, Show } from "solid-js";
import { Spinner } from "../../ui/Spinner";
import { OptionText } from "./QuestionPrompt";
import { givenAnswers, questionsOf, type Question } from "./questions";
import type { ToolCall } from "./ToolCard";
import "./QuestionCard.css";

export function QuestionCard(props: {
  tool: ToolCall;
  isOpen(id: string): boolean;
  onToggle(id: string, open: boolean): void;
  onAnswerNow?(tool: ToolCall): void;
}) {
  const questions = createMemo(() => questionsOf(props.tool.input));
  const given = createMemo(() => givenAnswers(questions(), props.tool.output ?? ""));

  const Line = (line: { question: Question; index: number }) => {
    const id = () => `${props.tool.id}:${line.index}`;
    const open = () => props.isOpen(id());
    const answer = () => given()[line.index];
    const answered = () => answer() && !answer()!.decided;
    return (
      <div class="tool" classList={{ open: open() }}>
        <div class="question-line">
          <button type="button" class="tool-head" aria-expanded={open()} onClick={() => props.onToggle(id(), !open())}>
            <span class="tool-icon" classList={{ "question-answered": !!answered() }}>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d={answered() ? "M3.5 8.5l3 3 6-7" : "M4 8h8"} />
              </svg>
            </span>
            <span class="tool-name">{answer() ? line.question.header : "Not answered"}</span>
            <span class="tool-summary question-given" data-tip-cut data-tip={answer()?.text ?? line.question.question}>
              {answer()?.text ?? line.question.question}
            </span>
            <svg class="tool-chevron" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M6 4l4 4-4 4" />
            </svg>
          </button>
          <Show when={!answer() && line.index === 0 && props.onAnswerNow}>
            {(answerNow) => (
              <button type="button" class="question-now" onClick={() => answerNow()(props.tool)}>
                Answer now
              </button>
            )}
          </Show>
        </div>
        <Show when={open()}>
          <div class="tool-body">
            <p class="question-asked">{line.question.question}</p>
            <ul class="question-offered">
              <For each={line.question.options}>
                {(option, index) => (
                  <li>
                    <span class="tool-icon question-answered">
                      <Show when={answer()?.picked.includes(index())}>
                        <svg viewBox="0 0 16 16" role="img" aria-label="Picked">
                          <path d="M3.5 8.5l3 3 6-7" />
                        </svg>
                      </Show>
                    </span>
                    <OptionText option={option} />
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>
      </div>
    );
  };

  return (
    <Show
      when={props.tool.status !== "running"}
      fallback={
        <Show when={!questions().length}>
          <p class="meta question-writing" role="status">
            <Spinner /> Writing a question
          </p>
        </Show>
      }
    >
      <For each={questions()}>{(question, index) => <Line question={question} index={index()} />}</For>
    </Show>
  );
}
