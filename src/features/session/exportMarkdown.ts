import type { Block, Code, ExportFile } from "./exportBlocks";

export interface ExportHead {
  title: string;
  about: string;
  /** Said at the end, when the session was still going on. */
  ending: string | null;
}

/** Longer than any run of backticks inside it. */
function fence({ language, text }: Code): string {
  const longest = Math.max(2, ...(text.match(/`{3,}/g) ?? []).map((run) => run.length));
  const marks = "`".repeat(longest + 1);
  return `${marks}${language === "text" ? "" : language}\n${text}\n${marks}`;
}

const label = (text: string) => text.replace(/[[\]\\]/g, "\\$&").replace(/\s+/g, " ");

const file = ({ name, picture, text }: ExportFile) =>
  picture
    ? `![${label(name)}](${picture})`
    : text
      ? `Attached: ${label(name)}\n\n${fence({ language: "text", text })}`
      : `Attached: ${label(name)}`;

const quoted = (text: string) => text.replace(/^/gm, "> ").replace(/^> $/gm, ">");

const inlineCode = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  if (!line) return "";
  return line.includes("`") ? ` \`\` ${line} \`\`` : ` \`${line}\``;
};

function write(block: Block): string {
  switch (block.kind) {
    case "you": {
      const when = [block.at, block.note].filter(Boolean).join(" · ");
      return [`## You${when ? ` · ${when}` : ""}`, block.text, ...block.files.map(file)].filter(Boolean).join("\n\n");
    }
    case "reply":
      return block.markdown;
    case "aside":
      return quoted(`**${block.title}**\n\n${block.markdown}`);
    case "note":
      return `*${block.text.replace(/\s+/g, " ")}*`;
    case "step": {
      const head = `**${block.name}**${inlineCode(block.about)}${block.note ? ` (${block.note})` : ""}`;
      const inside = block.inside.length ? [quoted(block.inside.map(write).join("\n\n"))] : [];
      return [head, ...block.code.map(fence), ...block.files.map(file), ...inside].join("\n\n");
    }
  }
}

export function toMarkdown(blocks: Block[], head: ExportHead): string {
  const parts = [`# ${head.title}`, head.about];
  let speaker = "";
  for (const block of blocks) {
    const now = block.kind === "you" ? "you" : "claude";
    if (now === "claude" && speaker !== now) parts.push("## Claude");
    speaker = now;
    parts.push(write(block));
  }
  if (head.ending) parts.push("---", head.ending);
  return `${parts.filter(Boolean).join("\n\n")}\n`;
}
