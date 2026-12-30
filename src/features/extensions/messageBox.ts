import { messageBox, shakeBox, type Mark } from "../session";
import { record, requireCommand, words, type Running } from "./calls";

const MOST_MARKS = 500;
const MOST_CHOICES = 8;

export function boxNow() {
  const box = messageBox.active();
  if (!box) return null;
  return { text: box.textarea.value, caret: box.textarea.selectionStart, version: messageBox.version() };
}

const list = (value: unknown, most: number) => (Array.isArray(value) ? value.slice(0, most) : []);
const place = (value: unknown) => (Number.isInteger(value) ? (value as number) : -1);

export function readMark(running: Running, given: unknown): Mark {
  const { start, end, kind, tip, choices, actions } = record(given);
  return {
    owner: running.extension.id,
    start: place(start),
    end: place(end),
    kind: kind === "hint" ? "hint" : "spelling",
    tip: words(tip),
    choices: list(choices, MOST_CHOICES)
      .map((choice) => words(choice))
      .filter(Boolean),
    actions: list(actions, MOST_CHOICES)
      .map(record)
      .map(({ title, command, args }) => {
        requireCommand(running.extension, words(command));
        return { label: words(title, 60) || words(command), run: () => running.choose(words(command), args) };
      }),
  };
}

export const markBox = (running: Running, marks: unknown, version: unknown) =>
  messageBox.mark(
    running.extension.id,
    list(marks, MOST_MARKS).map((mark) => readMark(running, mark)),
    place(version),
  );

export function insertInBox(text: string) {
  const box = messageBox.active();
  if (!box) throw new Error("There is no message box to write in.");
  box.replace(box.textarea.selectionStart, box.textarea.selectionEnd, text);
}

export function replaceInBox({ start, end, text, version }: Record<string, unknown>) {
  const box = messageBox.active();
  if (!box || version !== messageBox.version()) return false;
  const [from, to] = [place(start), place(end)];
  if (from < 0 || to < from || to > box.textarea.value.length) throw new Error("That place isn't in the text.");
  box.replace(from, to, words(text, 200_000));
  return true;
}

export function shake(strength: unknown) {
  const box = messageBox.active();
  if (box) shakeBox(box, typeof strength === "number" && Number.isFinite(strength) ? strength : 2);
}
