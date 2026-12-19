import { describe, expect, it } from "vitest";
import { findLinks, localPort, serverOf } from "./links";

describe("findLinks", () => {
  it("finds the address a dev server prints", () => {
    const line = "  ➜  Local:   http://localhost:5174/";
    expect(findLinks(line)).toEqual([{ start: 14, end: 36, url: "http://localhost:5174/" }]);
  });

  it("leaves out punctuation that follows an address", () => {
    expect(findLinks("see (https://vite.dev/guide/).").map((link) => link.url)).toEqual(["https://vite.dev/guide/"]);
    expect(findLinks("open 'http://127.0.0.1:3000', then").map((link) => link.url)).toEqual(["http://127.0.0.1:3000"]);
  });

  it("finds every address on a line and ignores plain text", () => {
    const line = "http://localhost:5173/ and http://[::1]:8080/app";
    expect(findLinks(line).map((link) => link.url)).toEqual(["http://localhost:5173/", "http://[::1]:8080/app"]);
    expect(findLinks("no address, just localhost:5173")).toEqual([]);
  });
});

describe("localPort", () => {
  it("gives the port of addresses on this machine only", () => {
    expect(localPort("http://localhost:5174/")).toBe(5174);
    expect(localPort("http://127.0.0.1:3000")).toBe(3000);
    expect(localPort("http://[::1]:8080/app")).toBe(8080);
    expect(localPort("http://localhost/")).toBe(80);
    expect(localPort("https://localhost/")).toBe(443);
    expect(localPort("http://192.168.1.4:5174/")).toBeNull();
    expect(localPort("https://vite.dev/guide/")).toBeNull();
  });
});

describe("serverOf", () => {
  it("treats paths on one server as the same server", () => {
    expect(serverOf("http://localhost:5174/")).toBe(serverOf("http://localhost:5174/docs"));
    expect(serverOf("http://localhost:5174/")).not.toBe(serverOf("http://localhost:5175/"));
  });
});
