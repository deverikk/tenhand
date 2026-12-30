import { describe, expect, it } from "vitest";
import { awayBounds, DEVICES, frame, isLocal, originOf, resolveAddress } from "./address";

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

describe("originOf", () => {
  it("keeps the scheme, host and port of a web address only", () => {
    expect(originOf("https://App.Example.com:443/orders?token=abc#top")).toBe("https://app.example.com");
    expect(originOf("http://app.example.com:8080")).toBe("http://app.example.com:8080");
    expect(originOf("https://localhost@evil.test/")).toBe("https://evil.test");
    for (const other of ["about:blank", "file:///C:/a", "blob:https://a.test/1", "chrome-error://chromewebdata/", ""]) {
      expect(originOf(other)).toBeNull();
    }
  });
});

describe("awayBounds", () => {
  it("lies outside the window, at the size the page had or its device has", () => {
    const away = awayBounds(device("responsive"), false, { width: 600, height: 400 }, 1.5);
    expect(away).toMatchObject({ width: 900, height: 600 });
    expect(away.x + away.width).toBeLessThan(0);
    expect(awayBounds(device("responsive"), false, null, 1)).toMatchObject({ width: 1280, height: 800 });
    expect(awayBounds(device("phone"), true, { width: 600, height: 400 }, 2)).toMatchObject({
      width: 1688,
      height: 780,
    });
  });
});
