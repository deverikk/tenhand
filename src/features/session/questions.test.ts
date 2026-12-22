import { describe, expect, it } from "vitest";
import {
  answeredInput,
  answerMessage,
  givenAnswers,
  isAnswered,
  newAnswer,
  pick,
  questionsOf,
  typeOwn,
} from "./questions";

const input = {
  questions: [
    {
      question: "How should people sign in?",
      header: "Sign-in",
      multiSelect: false,
      options: [
        { label: "Email link (Recommended)", description: "No passwords to store" },
        { label: "Password", description: "Familiar", preview: "```\n[ user ]\n```" },
      ],
    },
    {
      question: "Which exports?",
      header: "Exports",
      multiSelect: true,
      options: [
        { label: "PDF", description: "" },
        { label: "CSV", description: "" },
      ],
    },
  ],
};
const questions = questionsOf(input);
const [signIn, exports] = questions;

const result = (first: string, second: string, end = ". You can now continue with these answers in mind.") =>
  `Your questions have been answered: "How should people sign in?"="${first}", "Which exports?"="${second}"${end}`;

describe("questionsOf", () => {
  it("shows the recommendation apart from the option's name", () => {
    expect(signIn.options[0]).toMatchObject({ name: "Email link", recommended: true });
    expect(signIn.options[1]).toMatchObject({ name: "Password", recommended: false, preview: "[ user ]" });
  });

  it("finds nothing in input that is still streaming or malformed", () => {
    expect(questionsOf(undefined)).toEqual([]);
    expect(questionsOf({ questions: [null, { header: "x" }] })).toEqual([]);
  });
});

describe("answering", () => {
  it("starts on the recommendation, only where there is one", () => {
    expect(newAnswer(signIn).picked).toEqual([0]);
    expect(isAnswered(newAnswer(exports))).toBe(false);
  });

  it("lets your own words replace a single pick, and join several", () => {
    expect(typeOwn(signIn, newAnswer(signIn), "SSO")).toMatchObject({ picked: [], own: "SSO" });
    expect(typeOwn(exports, pick(exports, newAnswer(exports), 1), "XML")).toMatchObject({ picked: [1], own: "XML" });
  });

  it("switches a box on and off", () => {
    const on = pick(exports, newAnswer(exports), 0);
    expect(on.picked).toEqual([0]);
    expect(pick(exports, on, 0).picked).toEqual([]);
  });

  it("sends Claude its own labels, and shows you the short names", () => {
    const answers = [newAnswer(signIn), typeOwn(exports, pick(exports, newAnswer(exports), 0), "XML")];
    expect(answeredInput(input, questions, answers)).toEqual({
      ...input,
      answers: { "How should people sign in?": "Email link (Recommended)", "Which exports?": "PDF, XML" },
    });
    expect(answerMessage(questions, answers)).toBe("About Sign-in: Email link\nAbout Exports: PDF, XML");
  });
});

describe("givenAnswers", () => {
  it("reads picks and typed words back from the result", () => {
    expect(givenAnswers(questions, result("Email link (Recommended)", "PDF, CSV, XML"))).toEqual([
      { text: "Email link", decided: false, picked: [0] },
      { text: "PDF, CSV, XML", decided: false, picked: [0, 1] },
    ]);
  });

  it("tells a choice left to Claude from an answer", () => {
    const answers = [{ ...newAnswer(signIn), decided: true }, pick(exports, newAnswer(exports), 1)];
    const sent = answeredInput(input, questions, answers).answers;
    const output = result(sent["How should people sign in?"], sent["Which exports?"], ". Read the answers carefully");
    expect(givenAnswers(questions, output)).toEqual([
      { text: "Claude decides", decided: true, picked: [] },
      { text: "CSV", decided: false, picked: [1] },
    ]);
  });

  it("keeps quotes in a typed answer", () => {
    expect(givenAnswers(questions, result('say "hi", then go', "CSV"))[0]?.text).toBe('say "hi", then go');
    expect(givenAnswers(questions, "The user did not answer the questions.")).toEqual([null, null]);
  });
});
