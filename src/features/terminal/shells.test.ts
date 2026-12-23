import { describe, expect, it } from "vitest";
import { defaultShell, mountedPath, parseTerminal, shellName } from "./shells";

const defaults = { shell: "powershell", textSize: 12, askBeforeClosing: true, copyOnSelect: false };

describe("terminal settings", () => {
  it("fall back to the defaults", () => {
    for (const raw of [null, "{oops", "null", '{"shell":3,"textSize":99,"askBeforeClosing":"no"}']) {
      expect(parseTerminal(raw), String(raw)).toEqual(defaults);
    }
  });

  it("keep what was chosen", () => {
    const chosen = { shell: "wsl:Ubuntu", textSize: 14, askBeforeClosing: false, copyOnSelect: true };
    expect(parseTerminal(JSON.stringify(chosen))).toEqual(chosen);
  });
});

describe("shells", () => {
  it("have a name even when they're gone", () => {
    expect(shellName("git-bash")).toBe("Git Bash");
    expect(shellName("wsl:Ubuntu-24.04")).toBe("Ubuntu-24.04");
  });

  it("use PowerShell when the chosen one is gone", () => {
    const found = [{ id: "powershell", name: "PowerShell", wsl: false }];
    expect(defaultShell("git-bash", found)).toBe("powershell");
    expect(defaultShell("powershell", found)).toBe("powershell");
    expect(defaultShell("git-bash", null)).toBe("git-bash");
  });

  it("reach a Windows folder through /mnt in Linux", () => {
    expect(mountedPath("C:\\code\\my app")).toBe("/mnt/c/code/my app");
    expect(mountedPath("D:\\")).toBe("/mnt/d");
    expect(mountedPath("\\\\wsl.localhost\\Ubuntu\\home")).toBeNull();
  });
});
