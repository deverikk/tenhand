import { describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { DEFAULTS, deliver, parsePreferences } = await import("./preferences");

describe("parsePreferences", () => {
  it("uses the defaults when nothing is stored", () => {
    expect(parsePreferences(null)).toEqual(DEFAULTS);
  });

  it("keeps stored values it knows", () => {
    const stored = {
      events: {
        permission: { delivery: "app", sound: false },
        finished: { delivery: "off", sound: true },
        failed: { delivery: "toast", sound: false },
        limit: { delivery: "toast", sound: true },
      },
      github: { ...DEFAULTS.github, newComment: { mode: "on", sound: true }, conflict: { mode: "off", sound: false } },
      approveFromToast: false,
      remindAfter: 30,
    };
    expect(parsePreferences(JSON.stringify(stored))).toEqual(stored);
  });

  it("fills in GitHub settings saved before they existed, and drops unknown modes", () => {
    const older = { events: DEFAULTS.events, approveFromToast: true };
    expect(parsePreferences(JSON.stringify(older)).github).toEqual(DEFAULTS.github);
    const odd = { github: { checksFailed: { mode: "loud", sound: "yes" } } };
    expect(parsePreferences(JSON.stringify(odd)).github.checksFailed).toEqual(DEFAULTS.github.checksFailed);
  });

  it("fills in each missing or unknown value on its own", () => {
    const stored = {
      events: { finished: { delivery: "loud" }, failed: "off" },
      approveFromToast: "yes",
      remindAfter: 7,
    };
    expect(parsePreferences(JSON.stringify(stored))).toEqual(DEFAULTS);
    const partial = { events: { finished: { sound: true } } };
    expect(parsePreferences(JSON.stringify(partial)).events.finished).toEqual({ delivery: "toast", sound: true });
  });

  it("survives a damaged value", () => {
    expect(parsePreferences("{not json")).toEqual(DEFAULTS);
    expect(parsePreferences("null")).toEqual(DEFAULTS);
  });
});

describe("deliver", () => {
  it("shows a toast wherever it would go", () => {
    expect(deliver("windows", "toast")).toBe("windows");
    expect(deliver("app", "toast")).toBe("app");
    expect(deliver("none", "toast")).toBe("none");
  });

  it("keeps in-app ones inside Tenhand", () => {
    expect(deliver("windows", "app")).toBe("none");
    expect(deliver("app", "app")).toBe("app");
  });

  it("shows nothing when off", () => {
    expect(deliver("windows", "off")).toBe("none");
    expect(deliver("app", "off")).toBe("none");
  });
});
