import { expect, it } from "vitest";
import { createReminders } from "./reminders";

const MINUTE = 60_000;
const nowhere = () => false;

it("reminds three times, each after the same wait", () => {
  const reminders = createReminders();
  reminders.add("r1", "a", 0);
  const at = (minutes: number) => reminders.due(minutes * MINUTE, 10, nowhere).length;
  expect([9, 10, 11, 20, 30, 40, 90].map(at)).toEqual([0, 1, 0, 1, 1, 0, 0]);
});

it("waits again after you looked, and stops once answered or off", () => {
  const reminders = createReminders();
  reminders.add("r1", "a", 0);
  expect(reminders.due(9 * MINUTE, 10, () => true)).toEqual([]);
  expect(reminders.due(12 * MINUTE, 10, nowhere)).toEqual([]);
  expect(reminders.due(19 * MINUTE, 0, nowhere)).toEqual([]);
  expect(reminders.due(19 * MINUTE, 10, nowhere)).toHaveLength(1);
  reminders.settled("r1");
  expect(reminders.due(60 * MINUTE, 10, nowhere)).toEqual([]);
});

it("brings everything that waits together, one for each session, oldest first", () => {
  const reminders = createReminders();
  reminders.add("r1", "a", 0);
  reminders.add("r2", "b", 4 * MINUTE);
  reminders.add("r3", "a", 5 * MINUTE);
  expect(reminders.due(10 * MINUTE, 10, nowhere).map((one) => one.requestId)).toEqual(["r1", "r2"]);
  expect(reminders.due(14 * MINUTE, 10, nowhere)).toEqual([]);
  reminders.ended("a");
  expect(reminders.due(20 * MINUTE, 10, nowhere).map((one) => one.requestId)).toEqual(["r2"]);
});
