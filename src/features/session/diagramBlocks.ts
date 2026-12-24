import { drawDiagram, FONT_SIZE, isDrawing, shade, shadeFor, type Drawing, type Mistake } from "./diagrams";

const LEAST_TEXT = 11;

function picture({ url, width, height }: Drawing, source: string): HTMLElement {
  const image = document.createElement("img");
  image.src = url;
  image.alt = source;
  image.draggable = false;
  image.style.width = `min(100%, ${width}px, ${((50 * width) / height).toFixed(2)}vh)`;
  // Below this the words are too small to read, so it scrolls instead.
  image.style.minWidth = `${Math.floor((width * LEAST_TEXT) / FONT_SIZE)}px`;
  image.style.aspectRatio = `${width} / ${height}`;
  return image;
}

function mistake({ line, reason }: Mistake, source: string, canAsk: boolean): HTMLElement[] {
  const note = document.createElement("div");
  note.className = "diagram-note block-ui";
  const words = document.createElement("span");
  words.textContent = line
    ? `This diagram has a mistake on line ${line}, so it can't be drawn.`
    : "This diagram can't be drawn.";
  words.dataset.tip = reason;
  note.append(words);
  if (canAsk) {
    const ask = document.createElement("button");
    ask.type = "button";
    ask.className = "diagram-ask";
    ask.textContent = "Ask Claude to fix";
    note.append(ask);
  }
  const text = document.createElement("pre");
  text.className = "block-scroll";
  source.split("\n").forEach((content, index) => {
    const row = document.createElement("code");
    row.textContent = `${content}\n`;
    if (index + 1 === line) row.className = "wrong";
    text.append(row);
  });
  return [note, text];
}

export const fixRequest = (source: string, line: number | null, reason: string) =>
  `This Mermaid diagram can't be drawn${line ? `, because of line ${line}` : ""}: ${reason}\n\n` +
  `\`\`\`\n${source}\n\`\`\`\n\nPlease fix it and show it again.`;

async function fill(block: HTMLElement, canAsk: boolean) {
  const { source = "" } = block.dataset;
  const on = shadeFor(source, shade());
  if (block.dataset.on === on) return;
  block.dataset.on = on;
  try {
    const drawn = await drawDiagram(source, on);
    if (block.dataset.on !== on) return;
    const view = block.querySelector(".diagram-view")!;
    if (isDrawing(drawn)) view.replaceChildren(picture(drawn, source));
    else {
      view.replaceChildren(...mistake(drawn, source, canAsk));
      block.dataset.ask = fixRequest(source, drawn.line, drawn.reason);
    }
    block.classList.toggle("broken", !isDrawing(drawn));
    block.classList.add("drawn");
  } catch (error) {
    console.error("[session] could not draw a diagram", error);
    delete block.dataset.on;
    const text = document.createElement("pre");
    text.textContent = source;
    block.querySelector(".diagram-view")?.replaceChildren(text);
  }
}

const blocksIn = (root: HTMLElement) => root.querySelectorAll<HTMLElement>(".diagram-block");

/** Diagrams already drawn in a message, to put back after its text changes so they don't blink. */
export function keepDiagrams(root: HTMLElement): (root: HTMLElement) => void {
  const kept = [...blocksIn(root)].filter((block) => block.classList.contains("drawn"));
  return (root) => {
    if (!kept.length) return;
    for (const block of blocksIn(root)) {
      const at = kept.findIndex(({ dataset }) => dataset.source === block.dataset.source);
      if (at >= 0) block.replaceWith(...kept.splice(at, 1));
    }
  };
}

/** Draws the diagrams in a message that have arrived whole, in the colours of the app's theme. */
export function hydrateDiagrams(root: HTMLElement, canAsk: boolean) {
  for (const block of blocksIn(root)) if (!("arriving" in block.dataset)) void fill(block, canAsk);
}
