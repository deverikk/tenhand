import { describe, expect, it } from "vitest";
import { timeOfDay } from "../../core/clock";
import { dayMark } from "./messageTimes";

const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const now = at(22, 15);

describe("the line above a message", () => {
  it("marks a new day", () => {
    const turn = (day: number) => ({ sentAt: at(day, 9) });
    expect(dayMark(turn(22), turn(21), now)).toBe("Today");
    expect(dayMark(turn(21), turn(20), now)).toBe("Yesterday");
    expect(dayMark(turn(10), turn(9), now)).toMatch(/10/);
    expect(dayMark(turn(22), turn(22), now)).toBeNull();
  });

  it("marks a new day also when the reply before it ran past midnight", () => {
    const before = { sentAt: at(21, 23, 50), repliedAt: at(22, 0, 10) };
    expect(dayMark({ sentAt: at(22, 0, 20) }, before, now)).toBe("Today");
  });

  it("marks a pause of more than six hours, counted from the end of the reply", () => {
    const turn = { sentAt: at(22, 14) };
    expect(dayMark(turn, { sentAt: at(22, 7) }, now)).toBe(`Today, ${timeOfDay(turn.sentAt)}`);
    expect(dayMark(turn, { sentAt: at(22, 7), repliedAt: at(22, 9) }, now)).toBeNull();
  });

  it("starts a chat only when it isn't from today", () => {
    expect(dayMark({ sentAt: at(21, 9) }, undefined, now)).toBe("Yesterday");
    expect(dayMark({ sentAt: at(22, 9) }, undefined, now)).toBeNull();
  });

  it("stays away without times", () => {
    expect(dayMark({}, { sentAt: at(21, 9) }, now)).toBeNull();
    expect(dayMark({ sentAt: at(22, 9) }, {}, now)).toBeNull();
  });
});
