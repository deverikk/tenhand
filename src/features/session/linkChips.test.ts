import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { githubChips, promptHtml } from "./linkChips";

const md = new MarkdownIt({ html: false, linkify: true }).use(githubChips);
const render = (text: string, repo: string | null = "deverikk/tenhand") => md.render(text, { repo });

describe("link chips", () => {
  it("turns bare and labelled GitHub links into chips", () => {
    expect(render("Built on https://github.com/deverikk/tenhand/pull/107 today")).toContain(
      '<a class="gh-chip" href="https://github.com/deverikk/tenhand/pull/107"',
    );
    const labelled = render("See [the PR](https://github.com/acme/api/issues/12).");
    expect(labelled).toContain("<b>acme/api#12</b>");
    expect(labelled).not.toContain("the PR");
  });

  it("leaves other links and code alone", () => {
    expect(render("https://github.com/deverikk/tenhand")).not.toContain("gh-chip");
    expect(render("`https://github.com/deverikk/tenhand/pull/1`")).not.toContain("gh-chip");
    expect(render("```\nhttps://github.com/deverikk/tenhand/pull/1\n```")).not.toContain("gh-chip");
  });

  it("chips #123 references in text, but not in code or inside other links", () => {
    expect(render("Merged in #107, see acme/api#12.")).toContain("<b>#107</b>");
    expect(render("Merged in #107, see acme/api#12.")).toContain("<b>acme/api#12</b>");
    expect(render("`#107` and\n\n```\n#107\n```")).not.toContain("gh-chip");
    expect(render("[ticket #107](https://example.com)")).not.toContain("gh-chip");
    expect(render("Merged in #107", null)).not.toContain("gh-chip");
  });

  it("leaves links as text while a block streams", () => {
    expect(md.render("See #107", { repo: "deverikk/tenhand", chips: false })).not.toContain("gh-chip");
  });

  it("chips links in a sent message and escapes the rest", () => {
    const html = promptHtml("Rebase https://github.com/deverikk/tenhand/pull/109, <b>now</b>", "deverikk/tenhand");
    expect(html).toContain("<b>#109</b>");
    expect(html).toMatch(/<\/a>, &lt;b&gt;now&lt;\/b&gt;$/);
    expect(promptHtml("Is #108 merged?", "deverikk/tenhand")).toMatch(
      /^Is <a class="gh-chip"[^>]*>.*<b>#108<\/b>.*<\/a> merged\?$/,
    );
  });
});
