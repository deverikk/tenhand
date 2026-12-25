import { describe, expect, it } from "vitest";
import { asksForPassword, distinctNames, lastLines } from "./reading";

describe("reading a terminal", () => {
  it("tells terminals with the same name apart", () => {
    expect(distinctNames(["App", "PowerShell", "PowerShell", "PowerShell"])).toEqual([
      "App",
      "PowerShell",
      "PowerShell (2)",
      "PowerShell (3)",
    ]);
  });

  it("gives only the lines that were asked for, and never more than fit", () => {
    const output = Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join("\n");
    expect(lastLines(output, 2)).toBe("line 299\nline 300");
    expect(lastLines(output).split("\n")).toHaveLength(200);
    expect(lastLines(output, 5000).split("\n")).toHaveLength(200);
    expect(lastLines("ready", 40)).toBe("ready");
  });

  it("covers keys, also one that starts above what is read", () => {
    expect(lastLines("API_KEY=abc123def456")).not.toContain("abc123");
    const key = "-----BEGIN PRIVATE KEY-----\nMIIabc\nMIIdef\nMIIghi";
    expect(lastLines(key, 1)).not.toContain("MII");
  });

  it("leaves a password prompt alone", () => {
    expect(asksForPassword("git push\nPassword for 'https://github.com': ")).toBe(true);
    expect(asksForPassword("Enter passphrase for key 'C:\\id_ed25519':\n")).toBe(true);
    expect(asksForPassword("[sudo] password for me:")).toBe(true);
    expect(asksForPassword("wrong password\nPS C:\\app>")).toBe(false);
    expect(asksForPassword("Local: http://localhost:1421/")).toBe(false);
    expect(asksForPassword("")).toBe(false);
  });
});
