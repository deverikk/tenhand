import MarkdownIt, { type Token } from "markdown-it";
import { formulaOf, math } from "./math";
import type { Turn } from "./messages";

const md = new MarkdownIt({ html: false, linkify: true }).use(math);

/** What Claude answered in a turn, as Markdown, without its steps and thinking. */
export const replyOf = (turn: Turn) =>
  turn.items.flatMap((item) => (item.kind === "text" && item.text.trim() ? [item.text.trim()] : [])).join("\n\n");

export const replyHtml = (markdown: string) => md.render(markdown);

export const isDiagram = ({ type, info }: Token) => type === "fence" && /^\s*(?:mermaid|mmd)\b/i.test(info);

/** Leaves out what is drawn instead of written, unless `drawn` is true. */
export const inlineText = (token: Token, drawn = true) =>
  (token.children ?? [])
    .map((part) => {
      if (part.type === "math_inline") return drawn ? formulaOf(part).raw : "";
      return part.type === "softbreak" || part.type === "hardbreak" ? "\n" : part.content;
    })
    .join("");

/** Markdown without its marks, for places that show them as they are. */
export function plainText(markdown: string, drawn = true): string {
  const lines: string[] = [];
  const lists: (number | null)[] = [];
  let bullet = "";
  let row: string[] | null = null;
  const tight = () => lists.length > 0 || row !== null;
  for (const token of md.parse(markdown, {})) {
    if (token.type === "bullet_list_open") lists.push(null);
    else if (token.type === "ordered_list_open") lists.push(Number(token.attrGet("start") ?? 1));
    else if (token.type.endsWith("_list_close")) {
      lists.pop();
      if (!lists.length) lines.push("");
    } else if (token.type === "list_item_open") {
      const number = lists.at(-1);
      bullet = `${"  ".repeat(lists.length - 1)}${typeof number === "number" ? `${number}.` : "-"} `;
      if (typeof number === "number") lists[lists.length - 1] = number + 1;
    } else if (token.type === "tr_open") row = [];
    else if (token.type === "tr_close") {
      lines.push(row!.join("\t"));
      row = null;
    } else if (token.type === "table_close") lines.push("");
    else if (token.type === "fence" || token.type === "code_block") lines.push(token.content.replace(/\n$/, ""), "");
    else if (!drawn && (token.type === "math_block" || isDiagram(token))) continue;
    else if (token.type === "math_block") lines.push(formulaOf(token).raw, "");
    else if (token.type === "inline") {
      const text = inlineText(token, drawn);
      if (row) row.push(text);
      else lines.push(bullet + text);
      bullet = "";
      if (!tight()) lines.push("");
    }
  }
  return lines.join("\n").trim();
}

export async function copyReply(markdown: string) {
  const type = (kind: string, text: string) => ({ [kind]: new Blob([text], { type: kind }) });
  await navigator.clipboard.write([
    new ClipboardItem({ ...type("text/html", replyHtml(markdown)), ...type("text/plain", plainText(markdown)) }),
  ]);
}
