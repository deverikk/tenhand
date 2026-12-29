export type ArtifactKind = "markdown" | "diagram" | "html" | "react" | "svg" | "image" | "pdf" | "table" | "text";

export interface KindInfo {
  kind: ArtifactKind;
  label: string;
  mime: string;
}

const IMAGES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
};

const extension = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();

/** How to show a file, picked by its extension. Anything unknown shows as plain text. */
export function kindOf(name: string): KindInfo {
  const ext = name.includes(".") ? extension(name) : "";
  if (ext === "md" || ext === "markdown") return { kind: "markdown", label: "Markdown", mime: "text/markdown" };
  if (ext === "mmd" || ext === "mermaid") return { kind: "diagram", label: "Mermaid", mime: "text/plain" };
  if (ext === "html" || ext === "htm") return { kind: "html", label: "HTML", mime: "text/html" };
  if (ext === "tsx" || ext === "jsx") return { kind: "react", label: "React", mime: "text/plain" };
  if (ext === "svg") return { kind: "svg", label: "SVG", mime: "image/svg+xml" };
  if (ext === "csv" || ext === "tsv") return { kind: "table", label: ext.toUpperCase(), mime: "text/csv" };
  if (ext === "pdf") return { kind: "pdf", label: "PDF", mime: "application/pdf" };
  if (IMAGES[ext]) return { kind: "image", label: "Image", mime: IMAGES[ext] };
  return { kind: "text", label: ext ? ext.toUpperCase() : "Text", mime: "text/plain" };
}

/** Text kinds the pane shows as they are, with a note for the ones it has no renderer for yet. */
export const KNOWN_TEXT = new Set(["txt", "log", "json", "yaml", "yml", "toml"]);

export const isKnownText = (name: string) => KNOWN_TEXT.has(name.includes(".") ? extension(name) : "txt");
