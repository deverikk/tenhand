import { openUrl } from "@tauri-apps/plugin-opener";
import MarkdownIt from "markdown-it";
import { highlight } from "./highlight";
import "./Markdown.css";

// Raw HTML off: replies are untrusted.
const md = new MarkdownIt({ html: false, linkify: true });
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

const onClick = (e: MouseEvent) => {
  const target = e.target as Element;
  const copy = target.closest<HTMLButtonElement>(".code-copy");
  if (copy) return void copyCode(copy);

  const link = target.closest("a");
  if (!link) return;
  e.preventDefault();
  const href = link.getAttribute("href") ?? "";
  if (EXTERNAL.test(href)) void openUrl(href).catch((error) => console.error("[markdown] could not open link", error));
};

export function Markdown(props: { text: string }) {
  return <div class="markdown" onClick={onClick} innerHTML={md.render(props.text)} />;
}
