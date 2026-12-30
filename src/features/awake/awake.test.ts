import { describe, expect, it } from "vitest";
import { parseAwake } from "./awake";

describe("parseAwake", () => {
  it("keeps the PC awake on mains power only, unless told otherwise", () => {
    expect(parseAwake(null)).toEqual({ enabled: true, onBattery: false, whileWaiting: false });
  });

  it("keeps stored choices", () => {
    expect(parseAwake('{"enabled":false,"onBattery":true,"whileWaiting":true}')).toEqual({
      enabled: false,
      onBattery: true,
      whileWaiting: true,
    });
  });

  it("replaces damaged values with the defaults", () => {
    expect(parseAwake("{broken")).toEqual({ enabled: true, onBattery: false, whileWaiting: false });
    expect(parseAwake('{"enabled":"no","onBattery":1}')).toEqual({
      enabled: true,
      onBattery: false,
      whileWaiting: false,
    });
    expect(parseAwake("null")).toEqual({ enabled: true, onBattery: false, whileWaiting: false });
  });
});
