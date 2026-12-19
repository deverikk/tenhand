import { describe, expect, it } from "vitest";
import { DEVICES, frame, isLocal, resolveAddress } from "./address";

const device = (id: string) => DEVICES.find((d) => d.id === id)!;

describe("resolveAddress", () => {
  const current = "http://localhost:5174/board?x=1";

  it("opens a bare path on the current server", () => {
    expect(resolveAddress("/settings", current)).toBe("http://localhost:5174/settings");
    expect(resolveAddress("/settings", null)).toBeNull();
  });

  it("adds the scheme an address leaves out", () => {
    expect(resolveAddress("localhost:5175/x", current)).toBe("http://localhost:5175/x");
    expect(resolveAddress("127.0.0.1:3000", current)).toBe("http://127.0.0.1:3000");
    expect(resolveAddress("vite.dev/guide/", current)).toBe("https://vite.dev/guide/");
    expect(resolveAddress("  https://example.com  ", current)).toBe("https://example.com");
  });

  it("refuses text that is not an address", () => {
    expect(resolveAddress("", current)).toBeNull();
    expect(resolveAddress("how do toasts work", current)).toBeNull();
    expect(resolveAddress("settings", current)).toBeNull();
  });
});

describe("isLocal", () => {
  it("knows addresses on this machine", () => {
    expect(isLocal("http://localhost:5174/")).toBe(true);
    expect(isLocal("http://[::1]:8080/")).toBe(true);
    expect(isLocal("https://vite.dev/")).toBe(false);
  });
});

describe("frame", () => {
  it("fills the pane when responsive", () => {
    expect(frame(device("responsive"), false, 600, 400)).toEqual({
      left: 0,
      top: 0,
      width: 600,
      height: 400,
      scale: 1,
      page: { width: 600, height: 400 },
    });
  });

  it("centres a fixed size that fits", () => {
    const f = frame(device("phone"), false, 1000, 1000);
    expect(f).toMatchObject({ left: 305, top: 78, width: 390, height: 844, scale: 1 });
  });

  it("shrinks a fixed size to fit, keeping the page at its real size", () => {
    const f = frame(device("laptop"), false, 640, 800);
    expect(f.scale).toBe(0.5);
    expect(f).toMatchObject({ width: 640, height: 400, top: 200, page: { width: 1280, height: 800 } });
  });

  it("swaps the sides when rotated", () => {
    expect(frame(device("phone"), true, 2000, 2000).page).toEqual({ width: 844, height: 390 });
  });
});
