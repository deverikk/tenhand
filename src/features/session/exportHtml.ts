import MarkdownIt from "markdown-it";
import { languageOf } from "./codeName";
import type { Block, Code, ExportFile } from "./exportBlocks";
import type { ExportHead } from "./exportMarkdown";
import style from "./exportPage.css?raw";
import { highlight } from "./highlight";
import { formulaOf, math } from "./math";
import { isDiagram } from "./replyCopy";

export interface Drawings {
  /** A formula as HTML that needs no fonts, or null when it isn't complete. */
  formula(tex: string, display: boolean): string | null;
  /** Diagrams as pictures, by their source. */
  diagrams: ReadonlyMap<string, string>;
}

// Raw HTML off: replies are untrusted.
const md = new MarkdownIt({ html: false, linkify: true }).use(math);
const { escapeHtml } = md.utils;

const drawingsOf = (env: unknown) => env as Drawings;
const codeHtml = ({ language, text }: Code) =>
  `<pre><code>${language === "text" ? escapeHtml(text) : (highlight(text, language) ?? escapeHtml(text))}</code></pre>`;

md.renderer.rules.math_inline = (tokens, idx, _options, env) => {
  const { tex, raw } = formulaOf(tokens[idx]);
  return drawingsOf(env).formula(tex, false) ?? escapeHtml(raw);
};
md.renderer.rules.math_block = (tokens, idx, _options, env) => {
  const { tex, raw } = formulaOf(tokens[idx]);
  return `<div class="wide">${drawingsOf(env).formula(tex, true) ?? escapeHtml(raw)}</div>`;
};
md.renderer.rules.fence = (tokens, idx, _options, env) => {
  const { content, info } = tokens[idx];
  const diagram = isDiagram(tokens[idx]) ? drawingsOf(env).diagrams.get(content.trimEnd()) : undefined;
  if (diagram) return `<div class="diagram"><img src="${escapeHtml(diagram)}" alt="Diagram"></div>`;
  const language = languageOf(info);
  if (language === "math") {
    const formula = drawingsOf(env).formula(content.trim(), true);
    if (formula) return `<div class="wide">${formula}</div>`;
  }
  return codeHtml({ language, text: content.replace(/\n$/, "") });
};
md.renderer.rules.table_open = () => `<div class="wide"><table>`;
md.renderer.rules.table_close = () => "</table></div>";

/** The diagrams in what Claude wrote, each once. */
export function diagramsIn(blocks: Block[]): string[] {
  const found = new Set<string>();
  const look = (block: Block) => {
    if (block.kind === "step") block.inside.forEach(look);
    if (!("markdown" in block) || !/mermaid|mmd/i.test(block.markdown)) return;
    for (const token of md.parse(block.markdown, {})) if (isDiagram(token)) found.add(token.content.trimEnd());
  };
  blocks.forEach(look);
  return [...found];
}

const file = ({ name, picture, text }: ExportFile) => {
  if (picture) return `<img class="picture" src="${escapeHtml(picture)}" alt="${escapeHtml(name)}">`;
  if (!text) return `<p class="file">${escapeHtml(name)}</p>`;
  return `<details><summary>${escapeHtml(name)}</summary>${codeHtml({ language: "text", text })}</details>`;
};

function write(block: Block, drawings: Drawings): string {
  switch (block.kind) {
    case "you": {
      const when = [block.at, block.note].filter(Boolean).join(" · ");
      return (
        `<section class="you" aria-label="You">${block.files.map(file).join("")}` +
        `${block.text ? `<div class="bubble">${escapeHtml(block.text)}</div>` : ""}` +
        `${when ? `<small>${escapeHtml(when)}</small>` : ""}</section>`
      );
    }
    case "reply":
      return `<div class="reply">${md.render(block.markdown, { ...drawings })}</div>`;
    case "aside":
      return (
        `<details${block.title === "Thinking" ? "" : " open"}><summary>${escapeHtml(block.title)}</summary>` +
        `<div class="reply">${md.render(block.markdown, { ...drawings })}</div></details>`
      );
    case "note":
      return `<p class="note">${escapeHtml(block.text)}</p>`;
    case "step": {
      const head =
        `<b>${escapeHtml(block.name)}</b> <span>${escapeHtml(block.about)}</span>` +
        `${block.note ? ` <em>${escapeHtml(block.note)}</em>` : ""}`;
      const body = block.code.map(codeHtml).join("") + block.inside.map((inner) => write(inner, drawings)).join("");
      const pictures = block.files.map(file).join("");
      return `${body ? `<details class="step"><summary>${head}</summary>${body}</details>` : `<p class="step">${head}</p>`}${pictures}`;
    }
  }
}

/** One file that opens anywhere: nothing in it runs, and nothing is fetched. */
export function toHtml(blocks: Block[], head: ExportHead, drawings: Drawings): string {
  const title = escapeHtml(head.title);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${title}</title>
<style>${style}</style>
</head>
<body>
<header><h1>${title}</h1><p>${escapeHtml(head.about)}</p></header>
<main>
${blocks.map((block) => write(block, drawings)).join("\n")}
</main>
${head.ending ? `<footer>${escapeHtml(head.ending)}</footer>\n` : ""}</body>
</html>
`;
}
