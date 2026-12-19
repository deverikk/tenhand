import { openUrl } from "@tauri-apps/plugin-opener";
import MarkdownIt from "markdown-it";
import { createEffect } from "solid-js";
import { highlight } from "./highlight";
import { copyLink, githubChips, hydrateChips } from "./linkChips";
import "./Markdown.css";

// Raw HTML off: replies are untrusted.
const md = new MarkdownIt({ html: false, linkify: true }).use(githubChips);
const { escapeHtml } = md.utils;

md.renderer.rules.fence = (tokens, idx) => {
  const { info, content } = tokens[idx];
  const language = info.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  const body = highlight(content, language) ?? escapeHtml(content);
  return (
    `<div class="code-block"><div class="code-header">` +
    `<span class="code-lang">${escapeHtml(language)}</span>` +
    `<button type="button" class="code-copy" aria-label="Copy code">Copy</button>` +
    `</div><pre><code>${body}</code></pre></div>`
  );
};

const EXTERNAL = /^(https?:|mailto:)/i;

const copyCode = async (button: HTMLButtonElement) => {
  const code = button.closest(".code-block")?.querySelector("code")?.textContent ?? "";
  try {
    await navigator.clipboard.writeText(code.replace(/\n$/, ""));
    button.textContent = "Copied";
  } catch (error) {
    console.error("[markdown] could not copy code", error);
    button.textContent = "Copy failed";
  }
  setTimeout(() => (button.textContent = "Copy"), 1500);
};

export const onLinkClick = (e: MouseEvent) => {
  const target = e.target as Element;
  const copy = target.closest<HTMLButtonElement>(".code-copy");
  if (copy) return void copyCode(copy);

  const link = target.closest("a");
  if (!link) return;
  e.preventDefault();
  const href = link.getAttribute("href") ?? "";
  if (EXTERNAL.test(href)) void openUrl(href).catch((error) => console.error("[markdown] could not open link", error));
};

// Right-click on a chip copies its link.
export const onChipMenu = (e: MouseEvent) => {
  const chip = (e.target as Element).closest<HTMLElement>(".gh-chip");
  if (!chip) return;
  e.preventDefault();
  void copyLink(chip);
};

/** `repo` is the session's GitHub repository, so links into it read as just #123. */
export function Markdown(props: { text: string; repo?: string | null; chips?: boolean }) {
  let root!: HTMLDivElement;
  createEffect(() => {
    root.innerHTML = md.render(props.text, { repo: props.repo ?? null, chips: props.chips });
    hydrateChips(root);
  });
  return <div class="markdown" ref={root} onClick={onLinkClick} onContextMenu={onChipMenu} />;
}
