import { describe, expect, it } from "vitest";
import { updateFeed } from "./updateFeed";

const file = (id: string) => {
  const inner = Buffer.concat([Buffer.from("ED"), Buffer.from(id), Buffer.alloc(32)]).toString("base64");
  return Buffer.from(`untrusted comment: test\n${inner}\n`).toString("base64");
};
const release = { version: "0.2.0", url: "https://example.com/setup.exe", pubkey: file("key-0001") };

describe("updateFeed", () => {
  it("points Windows at the signed installer", () => {
    const signature = file("key-0001");
    expect(updateFeed({ ...release, signature: `${signature}\n` })).toEqual({
      version: "0.2.0",
      platforms: { "windows-x86_64": { url: "https://example.com/setup.exe", signature } },
    });
  });

  it("refuses a signature that installed copies would reject", () => {
    expect(() => updateFeed({ ...release, signature: file("key-0002") })).toThrow("another key");
    expect(() => updateFeed({ ...release, signature: "" })).toThrow("another key");
  });
});
