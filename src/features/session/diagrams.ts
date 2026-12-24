import { createRoot, createSignal } from "solid-js";

export interface Drawing {
  /** The SVG as a picture, where nothing in it can run or load anything. */
  url: string;
  svg: string;
  width: number;
  height: number;
}

export interface Mistake {
  /** Null when the mistake isn't in one place. */
  line: number | null;
  reason: string;
}

export type Drawn = Drawing | Mistake;
export const isDrawing = (drawn: Drawn): drawn is Drawing => "svg" in drawn;

type Shade = "light" | "dark";

/** Follows the app's theme. */
export const shade = createRoot(() => {
  const root = document.documentElement;
  const now = (): Shade => (root.dataset.theme === "dark" ? "dark" : "light");
  const [value, setValue] = createSignal(now());
  new MutationObserver(() => setValue(now())).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  return value;
});

const COLOURS = {
  light: {
    background: "#ffffff",
    primaryColor: "#f5f5f7",
    primaryTextColor: "#1d1d1f",
    primaryBorderColor: "#c7c7cc",
    secondaryColor: "#f1e7d5",
    tertiaryColor: "#e6ebe2",
    lineColor: "#5e5e62",
    textColor: "#1d1d1f",
    noteBkgColor: "#f8f3ea",
    noteTextColor: "#1d1d1f",
    noteBorderColor: "#d3c09c",
  },
  dark: {
    background: "#1c1c1e",
    primaryColor: "#2a2a2d",
    primaryTextColor: "#f5f5f7",
    primaryBorderColor: "#55555a",
    secondaryColor: "#4a3f2d",
    tertiaryColor: "#37432f",
    lineColor: "#a1a1a6",
    textColor: "#f5f5f7",
    noteBkgColor: "#332c20",
    noteTextColor: "#f5f5f7",
    noteBorderColor: "#7d6a4b",
  },
} satisfies Record<Shade, Record<string, string>>;

export const FONT_SIZE = 14;

const OWN_COLOURS = /^\s*(?:classDef|style|linkStyle)\s|%%\{|\bthemeVariables\b|^\s*theme:/m;

/** A diagram with colours of its own is drawn on a light background, which they were picked for. */
export const shadeFor = (source: string, app: Shade): Shade => (OWN_COLOURS.test(source) ? "light" : app);

let count = 0;
const MOST = 60;
const drawings = new Map<string, Promise<Drawn>>();

async function make(source: string, on: Shade): Promise<Drawn> {
  const { default: mermaid, MermaidError } = await import("mermaid");
  try {
    const { svg, width, height } = await mermaid.render(`diagram-${++count}`, source, {
      config: {
        securityLevel: "strict",
        theme: "base",
        // Pictures can't use the app's own font.
        fontFamily: '"Segoe UI", sans-serif',
        fontSize: FONT_SIZE,
        themeVariables: { ...COLOURS[on], darkMode: on === "dark", fontSize: `${FONT_SIZE}px` },
        output: { cssVariables: false },
      },
    });
    const url = URL.createObjectURL(new Blob([sized(svg, width, height)], { type: "image/svg+xml" }));
    return { url, svg: sized(svg, width, height), width, height };
  } catch (error) {
    if (!(error instanceof MermaidError)) throw error;
    return { line: error.code === "SYNTAX" ? error.line : null, reason: error.shortMessage };
  }
}

/** With a size of its own, for places that don't fit it to a page. */
const sized = (svg: string, width: number, height: number) =>
  svg.replace(/^(<svg[^>]*?) width="100%"/, `$1 width="${Math.ceil(width)}" height="${Math.ceil(height)}"`);

export function drawDiagram(source: string, on: Shade): Promise<Drawn> {
  const key = `${on}\n${source}`;
  const known = drawings.get(key);
  if (known) return known;
  const drawn = make(source, on);
  drawings.set(key, drawn);
  drawn.catch(() => drawings.delete(key));
  if (drawings.size > MOST) {
    const [oldest, old] = drawings.entries().next().value!;
    drawings.delete(oldest);
    void old.then((gone) => isDrawing(gone) && URL.revokeObjectURL(gone.url)).catch(() => {});
  }
  return drawn;
}

/** On white, so it works in documents. */
export async function forDocuments(source: string): Promise<Drawing> {
  const drawn = await drawDiagram(source, "light");
  if (!isDrawing(drawn)) throw new Error(drawn.reason);
  return drawn;
}

export const svgFile = ({ svg }: Drawing) => svg.replace(/^<svg([^>]*?)style="/, '<svg$1style="background:#ffffff;');

const LARGEST = 8000;

export async function pngOf({ url, width, height }: Drawing): Promise<Blob> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const scale = Math.min(2, LARGEST / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The picture is too large.");
  return blob;
}
