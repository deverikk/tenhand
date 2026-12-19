import { describe, expect, it, vi } from "vitest";
import {
  chipLabel,
  createLinkCache,
  findRefs,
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

  it("finds #123 and owner/repo#123 standing on their own", () => {
    const text = "See #108, (acme/api#12) and #0 or item#3, page#4, &#39; https://x.dev/a#5 #7-beta";
    const found = findRefs(text, "deverikk/tenhand");
    expect(found.map((f) => text.slice(f.index, f.index + f.length))).toEqual(["#108", "acme/api#12"]);
    expect(found[0].ref).toEqual({
      owner: "deverikk",
      repo: "tenhand",
      kind: "issue",
      id: "108",
      url: "https://github.com/deverikk/tenhand/issues/108",
    });
    expect(found[1].ref).toMatchObject({ owner: "acme", repo: "api", id: "12" });
  });

  it("needs the session's repository for a bare #123", () => {
    expect(findRefs("#108 and acme/api#12", null).map((f) => f.ref.id)).toEqual(["12"]);
  });

  it("names a number by what GitHub says it is", () => {
    const ref = findRefs("#108", "deverikk/tenhand")[0].ref;
    expect(chipLabel(ref, state({ kind: "pull", title: "feat: x" }))).toBe("Pull request 108, open: x");
    expect(chipLabel(ref)).toBe("Issue 108");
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
    const cache = createLinkCache(read, { now: () => clock });
    const pull = parseGithubLink("https://github.com/acme/api/pull/1")!;
    await Promise.all([cache.get(pull), cache.get({ ...pull, owner: "ACME" })]);
    expect(read).toHaveBeenCalledTimes(1);
    clock = 61_000;
    await cache.get(pull);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("keeps what it read so a chip can be drawn without waiting", async () => {
    const cache = createLinkCache(async () => state({ title: "x" }));
    const pull = parseGithubLink("https://github.com/acme/api/pull/1")!;
    expect(cache.known(pull)).toBeUndefined();
    await cache.get(pull);
    expect(cache.known(pull)?.title).toBe("x");
  });

  it("saves merged pull requests and commits, and never reads them again", async () => {
    let saved: string | null = null;
    const store = { load: () => saved, save: (text: string) => void (saved = text) };
    const read = vi.fn(async (ref: { id: string }) => state({ state: ref.id === "1" ? "merged" : "open" }));
    let clock = 0;
    const first = createLinkCache(read, { now: () => clock, store });
    const merged = parseGithubLink("https://github.com/acme/api/pull/1")!;
    const open = parseGithubLink("https://github.com/acme/api/pull/2")!;
    await Promise.all([first.get(merged), first.get(open)]);
    clock = 10 * 60_000;
    await first.get(merged);
    expect(read).toHaveBeenCalledTimes(2);

    const after = createLinkCache(read, { store });
    expect(after.known(merged)?.state).toBe("merged");
    expect(after.known(open)).toBeUndefined();
  });

  it("turns a failed read into an unknown state with the reason", async () => {
    const cache = createLinkCache(async () => {
      throw new Error("offline");
    });
    const found = await cache.get(parseGithubLink("https://github.com/acme/api/issues/2")!);
    expect(found).toMatchObject({ state: "unknown", reason: "Error: offline" });
  });
});
