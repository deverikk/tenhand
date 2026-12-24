import type { KatexOptions } from "katex";

type Katex = typeof import("katex").default;

let katex: Katex | null = null;
let loading: Promise<Katex> | null = null;

const load = () =>
  (loading ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(
    ([module]) => (katex = module.default),
    (error: unknown) => {
      loading = null;
      throw error;
    },
  ));

const OPTIONS: KatexOptions = { strict: false, trust: false, maxSize: 20, maxExpand: 500 };

function draw(el: HTMLElement, { renderToString }: Katex) {
  const { tex = "", display } = el.dataset;
  try {
    el.innerHTML = renderToString(tex, { ...OPTIONS, displayMode: display === "true" });
    el.classList.add("drawn");
  } catch {
    el.dataset.tip = "Not a complete formula, so it stays as written.";
  }
}

/** Draws the formulas in a message. The first ones wait for the code that draws them. */
export function hydrateFormulas(root: HTMLElement) {
  const waiting = root.querySelectorAll<HTMLElement>(".math");
  if (!waiting.length) return;
  const drawAll = (library: Katex) => waiting.forEach((el) => draw(el, library));
  if (katex) drawAll(katex);
  else void load().then(drawAll, (error) => console.error("[session] could not draw formulas", error));
}
