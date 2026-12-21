import { describe, expect, it } from "vitest";
import { proposePrompt, resolvePrompt } from "./merge";

describe("resolving conflicts with Claude", () => {
  it("asks for a merge of the base, the files, tests and a commit without a push", () => {
    const prompt = resolvePrompt({ number: 130, title: "Keep terminal colors", head: "feat/terminal" }, "main", [
      { path: "src/TerminalPane.tsx", hunks: 2, kind: "contents" },
      { path: "docs/old.md", hunks: 0, kind: "modify/delete" },
    ]);
    expect(prompt).toContain(
      'Pull request #130 "Keep terminal colors" (branch `feat/terminal`) conflicts with `main`.',
    );
    expect(prompt).toContain("`git merge origin/main`");
    expect(prompt).toContain("- `src/TerminalPane.tsx` (2 conflicts)\n- `docs/old.md` (modify/delete)");
    expect(prompt).toContain("Don't push");
  });

  it("asks Claude to only propose, leaving staging and the commit to you", () => {
    const prompt = proposePrompt({ number: 114, title: "Keep scrollback", head: "fix/scrollback" }, "main", [
      "src/a.ts",
      "b.rs",
    ]);
    expect(prompt).toContain("A merge of `origin/main` into `fix/scrollback`");
    expect(prompt).toContain("- `src/a.ts`\n- `b.rs`");
    expect(prompt).toContain("Don't run `git add`, commit or push");
  });
});
