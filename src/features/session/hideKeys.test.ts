import { describe, expect, it } from "vitest";
import { createKeyHider } from "./hideKeys";

const hidden = (text: string) => createKeyHider().hide(text);
const TOKEN = `ghp_${"a1B2".repeat(9)}`;

describe("createKeyHider", () => {
  it("hides keys by their shape", () => {
    expect(hidden(`push with ${TOKEN}.`)).toBe("push with [hidden].");
    expect(hidden("Authorization: Bearer abcdefgh.12345678")).toBe("Authorization: Bearer [hidden]");
    expect(hidden("git clone https://me:hunter22@github.com/a/b")).toBe("git clone https://me:[hidden]@github.com/a/b");
    expect(hidden("-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----")).toBe(
      "-----BEGIN RSA PRIVATE KEY-----[hidden]-----END RSA PRIVATE KEY-----",
    );
  });

  it("hides what a name says is secret", () => {
    expect(hidden('"password": "correct horse"')).toBe('"password": "[hidden]"');
    expect(hidden("STRIPE_API_KEY=abc123def")).toBe("STRIPE_API_KEY=[hidden]");
    expect(hidden("login --token abc123def")).toBe("login --token [hidden]");
  });

  it("leaves code, ids and commits alone", () => {
    for (const text of [
      "const token: string = readToken(input);",
      "apiKey: process.env.API_KEY,",
      "TOKEN=$OTHER_TOKEN",
      "1b4e28ba-2fa1-41d2-883f-0016d3cca427",
      "9a0e1f2b3c4d5e6f708192a3b4c5d6e7f8091a2b",
      "mcp__tenhand__preview_screenshot_Of_Page_1234",
      "keepsTheMessagesThatWereReadWhileClaudeWorked",
    ]) {
      expect(hidden(text)).toBe(text);
    }
  });

  it("counts each key once", () => {
    const keys = createKeyHider();
    keys.hide(`${TOKEN} and ${TOKEN}`);
    keys.hide(`API_KEY=${TOKEN}`);
    keys.hide('secret = "another one"');
    expect(keys.count()).toBe(2);
  });
});
