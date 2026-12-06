import { openUrl } from "@tauri-apps/plugin-opener";
import MarkdownIt from "markdown-it";
import "./markdown.css";

// Raw HTML stays off: replies are untrusted text and must never become live markup.
const md = new MarkdownIt({ html: false, linkify: true });

const EXTERNAL = /^(https?:|mailto:)/i;

const openLink = (e: MouseEvent) => {
  const link = (e.target as Element).closest("a");
  if (!link) return;
  e.preventDefault();
  const href = link.getAttribute("href") ?? "";
  if (EXTERNAL.test(href)) void openUrl(href).catch((error) => console.error("[markdown] could not open link", error));
};

export function Markdown(props: { text: string }) {
  return <div class="markdown" onClick={openLink} innerHTML={md.render(props.text)} />;
}
