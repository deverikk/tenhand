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

  it("chips links in a sent message and escapes the rest", () => {
    const html = promptHtml("Rebase https://github.com/deverikk/tenhand/pull/109, <b>now</b>", "deverikk/tenhand");
    expect(html).toContain("<b>#109</b>");
    expect(html).toMatch(/<\/a>, &lt;b&gt;now&lt;\/b&gt;$/);
  });
});
