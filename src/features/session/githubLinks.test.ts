import { describe, expect, it, vi } from "vitest";
import {
  chipLabel,
  createLinkCache,
  fixPrompt,
  parseGithubLink,
  refLabel,
  shortTitle,
  type LinkState,
} from "./githubLinks";

const state = (more: Partial<LinkState>): LinkState => ({
  state: "open",
  title: null,
  head: null,
  base: null,
  files: null,
  checks: null,
  mergedAt: null,
  reason: null,
  ...more,
});

describe("github links", () => {
  it("reads pull requests, issues and commits, and nothing else", () => {
    expect(parseGithubLink("https://github.com/deverikk/tenhand/pull/108")).toMatchObject({
      owner: "deverikk",
      repo: "tenhand",
      kind: "pull",
      id: "108",
    });
    expect(parseGithubLink("https://github.com/acme/api/issues/12#issuecomment-1")?.kind).toBe("issue");
    expect(parseGithubLink("https://github.com/acme/api/commit/A3F91C2")).toMatchObject({
      kind: "commit",
      id: "a3f91c2",
    });
    expect(parseGithubLink("https://github.com/acme/api/pull/12/files")?.id).toBe("12");
    expect(parseGithubLink("https://github.com/acme/api")).toBeNull();
    expect(parseGithubLink("https://github.com/acme/api/pull/abc")).toBeNull();
    expect(parseGithubLink("https://gitlab.com/acme/api/pull/1")).toBeNull();
  });

  it("drops the owner for links into this session's repository", () => {
    const pull = parseGithubLink("https://github.com/deverikk/tenhand/pull/108")!;
    expect(refLabel(pull, "deverikk/Tenhand")).toBe("#108");
    expect(refLabel(pull, "acme/api")).toBe("deverikk/tenhand#108");
    expect(refLabel(pull, null)).toBe("deverikk/tenhand#108");
    const commit = parseGithubLink("https://github.com/deverikk/tenhand/commit/a3f91c2d")!;
    expect(refLabel(commit, "deverikk/tenhand")).toBe("a3f91c2");
    expect(refLabel(commit, null)).toBe("deverikk/tenhand@a3f91c2");
  });

  it("leaves out a conventional prefix in the short title", () => {
    expect(shortTitle("feat(preview): let Claude drive the preview")).toBe("let Claude drive the preview");
    expect(shortTitle("fix!: keep scrollback")).toBe("keep scrollback");
    expect(shortTitle("Kanban drag ghost")).toBe("Kanban drag ghost");
  });

  it("names a chip with its state and title", () => {
    const pull = parseGithubLink("https://github.com/deverikk/tenhand/pull/108")!;
    expect(chipLabel(pull)).toBe("Pull request 108");
    expect(chipLabel(pull, state({ title: "feat(preview): let Claude drive the preview" }))).toBe(
      "Pull request 108, open: let Claude drive the preview",
    );
    expect(chipLabel(pull, state({ state: "unknown" }))).toBe("Pull request 108");
  });

  it("drafts a fix request that names the failing checks", () => {
    const pull = parseGithubLink("https://github.com/deverikk/tenhand/pull/110")!;
    const failing = state({ checks: { passed: 5, failed: 1, running: 0, failedNames: ["test / windows"] } });
    expect(fixPrompt(pull, failing)).toBe(
      "Checks are failing on https://github.com/deverikk/tenhand/pull/110 (test / windows). Look at the failing check and fix it.",
    );
  });

  it("reads each link once a minute and shares the read between chips", async () => {
    let clock = 0;
    const read = vi.fn(async () => state({ title: "x" }));
    const cache = createLinkCache(read, () => clock);
    const pull = parseGithubLink("https://github.com/acme/api/pull/1")!;
    await Promise.all([cache.get(pull), cache.get({ ...pull, owner: "ACME" })]);
    expect(read).toHaveBeenCalledTimes(1);
    clock = 61_000;
    await cache.get(pull);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("turns a failed read into an unknown state with the reason", async () => {
    const cache = createLinkCache(async () => {
      throw new Error("offline");
    });
    const found = await cache.get(parseGithubLink("https://github.com/acme/api/issues/2")!);
    expect(found).toMatchObject({ state: "unknown", reason: "Error: offline" });
  });
});
