import { expect, test, vi } from "vitest";
import { markActions, pageActions, type Clicked } from "./pageActions";

const nothing: Clicked = {
  x: 0,
  y: 0,
  editable: false,
  selected: null,
  link: null,
  spellings: [],
  canCut: false,
  canCopy: false,
  canPaste: false,
};
const act = { edit: vi.fn(), openLink: vi.fn(), copyText: vi.fn() };
const menu = (clicked: Partial<Clicked>, more = {}) =>
  pageActions({ ...nothing, ...clicked }, "http://tauri.localhost", { ...act, ...more });
const labels = (clicked: Partial<Clicked>, more = {}) => menu(clicked, more).map(({ label }) => label);

test("no menu opens where there is nothing to do", () => {
  expect(menu({})).toEqual([]);
  expect(menu({ selected: " \n" })).toEqual([]);
  expect(menu({ link: "http://tauri.localhost/#part" })).toEqual([]);
  expect(menu({ link: "javascript:alert(1)" })).toEqual([]);
});

test("a field has its spellings first and turns off what can't be done", () => {
  const actions = menu({ editable: true, spellings: ["a", "b"], canPaste: true });
  expect(actions.map(({ label }) => label)).toEqual(["a", "b", "Cut", "Copy", "Paste", "Select all"]);
  expect(actions.filter(({ disabledReason }) => disabledReason).map(({ label }) => label)).toEqual(["Cut", "Copy"]);
  expect(actions.filter(({ separated }) => separated).map(({ label }) => label)).toEqual(["Cut"]);
});

test("links, pictures and selected text each have their own", () => {
  expect(labels({ link: "https://example.com", selected: "text" })).toEqual(["Open link", "Copy link", "Copy"]);
  expect(labels({}, { copyPicture: vi.fn() })).toEqual(["Copy picture"]);
  menu({ link: "mailto:a@example.com" })[1].run();
  expect(act.copyText).toHaveBeenCalledWith("a@example.com");
});

test("an underlined word offers its corrections, unless it changed meanwhile", () => {
  const box = { textarea: { value: "I recieve mail" }, replace: vi.fn() };
  const learn = { label: "Add to dictionary", run: vi.fn() };
  const mark = { owner: "a", start: 2, end: 9, kind: "spelling" as const, tip: "Unknown", choices: ["receive"] };
  const actions = markActions({ ...mark, actions: [learn] }, box);
  expect(actions.map(({ label, heading, separated }) => [label, heading, separated])).toEqual([
    ["receive", "Unknown", undefined],
    ["Add to dictionary", undefined, true],
  ]);
  actions[0].run();
  expect(box.replace).toHaveBeenCalledWith(2, 9, "receive");
  box.textarea.value = "Something else";
  actions[0].run();
  expect(box.replace).toHaveBeenCalledTimes(1);
  expect(markActions({ ...mark, choices: [], actions: [] }, box)).toEqual([]);
});
