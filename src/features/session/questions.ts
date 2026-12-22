import type { PermissionRequest } from "./protocol";

export const ASK_USER = "AskUserQuestion";

// Claude Code words a skipped question as "a skip is not a yes", which makes Claude ask again.
const LET_CLAUDE_DECIDE = "You decide. Use your own judgement and carry on.";

const RECOMMENDED = /\s*\(recommended\)\s*$/i;

export interface QuestionOption {
  /** What Claude expects back; `name` is the same without its "(Recommended)" ending. */
  label: string;
  name: string;
  recommended: boolean;
  description: string;
  preview: string;
}

export interface Question {
  question: string;
  header: string;
  multiSelect: boolean;
  options: QuestionOption[];
}

export interface Answer {
  picked: number[];
  own: string;
  decided: boolean;
  confirmed: boolean;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
const records = (value: unknown) =>
  (Array.isArray(value) ? value : []).filter(
    (item): item is Record<string, unknown> => typeof item === "object" && item !== null,
  );

const withoutFence = (preview: string) => preview.match(/^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/)?.[1] ?? preview;

export function questionsOf(input: Record<string, unknown> | undefined): Question[] {
  return records(input?.questions)
    .filter((item) => text(item.question))
    .map((item) => ({
      question: text(item.question),
      header: text(item.header) || "Question",
      multiSelect: item.multiSelect === true,
      options: records(item.options).map((option) => ({
        label: text(option.label),
        name: text(option.label).replace(RECOMMENDED, ""),
        recommended: RECOMMENDED.test(text(option.label)),
        description: text(option.description),
        preview: withoutFence(text(option.preview)),
      })),
    }));
}

export const isQuestion = (request: PermissionRequest) =>
  request.toolName === ASK_USER && questionsOf(request.input).length > 0;

const recommendedPick = (question: Question) => {
  const index = question.options.findIndex((option) => option.recommended);
  return index < 0 || question.multiSelect ? [] : [index];
};

export const newAnswer = (question: Question): Answer => ({
  picked: recommendedPick(question),
  own: "",
  decided: false,
  confirmed: false,
});

export function pick(question: Question, answer: Answer, index: number): Answer {
  if (!question.multiSelect) return { ...answer, picked: [index], own: "", decided: false };
  const picked = answer.picked.includes(index)
    ? answer.picked.filter((other) => other !== index)
    : [...answer.picked, index].sort((a, b) => a - b);
  return { ...answer, picked, decided: false };
}

export function typeOwn(question: Question, answer: Answer, own: string): Answer {
  if (question.multiSelect) return { ...answer, own, decided: false };
  return { ...answer, own, picked: own.trim() ? [] : recommendedPick(question), decided: false };
}

export const answerCount = (answer: Answer) => answer.picked.length + (answer.own.trim() ? 1 : 0);

export const isAnswered = (answer: Answer) => answer.decided || answerCount(answer) > 0;

function answerText(question: Question, answer: Answer): string {
  if (answer.decided) return LET_CLAUDE_DECIDE;
  return [...answer.picked.map((index) => question.options[index].label), answer.own.trim()].filter(Boolean).join(", ");
}

export function answeredInput(input: Record<string, unknown>, questions: Question[], answers: Answer[]) {
  return {
    ...input,
    answers: Object.fromEntries(
      questions.map((question, index) => [question.question, answerText(question, answers[index])]),
    ),
  };
}

export function answerMessage(questions: Question[], answers: Answer[]): string {
  return questions
    .map(({ header }, index) => {
      const answer = answers[index];
      if (answer.decided) return `About ${header}: you decide.`;
      const names = answer.picked.map((option) => questions[index].options[option].name);
      return `About ${header}: ${[...names, answer.own.trim()].filter(Boolean).join(", ")}`;
    })
    .join("\n");
}

export interface GivenAnswer {
  text: string;
  decided: boolean;
  picked: number[];
}

/** Reads the answers back from the tool's result, the only place a saved transcript keeps them. */
export function givenAnswers(questions: Question[], output: string): (GivenAnswer | null)[] {
  const marks = questions.map(({ question }) => `"${question}"="`);
  return questions.map((question, index) => {
    const at = output.indexOf(marks[index]);
    if (at < 0) return null;
    const rest = output.slice(at + marks[index].length);
    const ends = [
      ...marks.filter((_, other) => other !== index).map((mark) => rest.indexOf(`", ${mark}`)),
      rest.lastIndexOf('". You can now continue'),
      rest.lastIndexOf('". Read the answers'),
    ].filter((end) => end >= 0);
    const answer = ends.length ? rest.slice(0, Math.min(...ends)) : rest;
    if (answer === LET_CLAUDE_DECIDE) return { text: "Claude decides", decided: true, picked: [] };
    return readAnswer(question, answer);
  });
}

function readAnswer(question: Question, answer: string): GivenAnswer {
  const exact = question.options.findIndex((option) => option.label === answer);
  if (exact >= 0 || !question.multiSelect) {
    return {
      text: exact >= 0 ? question.options[exact].name : answer,
      decided: false,
      picked: exact >= 0 ? [exact] : [],
    };
  }
  const picked: number[] = [];
  const names: string[] = [];
  let rest = answer;
  question.options.forEach((option, index) => {
    if (rest !== option.label && !rest.startsWith(`${option.label}, `)) return;
    picked.push(index);
    names.push(option.name);
    rest = rest.slice(option.label.length + 2);
  });
  return { text: [...names, rest].filter(Boolean).join(", "), decided: false, picked };
}
