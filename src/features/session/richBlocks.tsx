import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { executeCommand } from "../../core";
import { editorAction, openInEditor } from "../editor";
import { extensionFor } from "./codeName";
import { current } from "./current";
import { fileTarget, type FileContext, type FileTarget } from "./fileChips";
import { copyPicture, savePng, saveSvg } from "./diagramFiles";
import { diagramViewer } from "./DiagramViewer";
import { baseName } from "./paths";
import { copyReply } from "./replyCopy";
import type { MenuAction } from "./SessionMenu";
import type { ShownFile } from "./shownFile";
import { toCsv } from "./tables";

/** The parts of a message with tools of their own, such as a code block. */
export const RICH_BLOCK = ".code-block, .table-block, .math-block, .diagram-block";

/** Also what has a menu but is part of a line, so Tab passes it. */
export const HAS_MENU = `${RICH_BLOCK}, .math`;

const isDiagram = (block: HTMLElement) => block.classList.contains("diagram-block");
/** Shown as its text, because it can't be drawn or isn't yet. */
const isBroken = (block: HTMLElement) => !block.querySelector(".diagram-view img");
const isTable = (block: HTMLElement) => block.classList.contains("table-block");

const icon = (d: string) => `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
const ICONS = {
  enlarge: icon("M9.5 3H13v3.5M13 3 9 7M6.5 13H3V9.5M3 13l4-4"),
  wrap: icon("M2.5 4h11M2.5 8h9a2 2 0 0 1 0 4H8.5M10 10.5 8.5 12l1.5 1.5M2.5 12h3"),
  copy: icon("M6 6h7v7H6zM3 10V3h7"),
  more: icon("M4 8h.01M8 8h.01M12 8h.01"),
  done: icon("M3.5 8.5l3 3 6-7"),
};

const LABELS = { enlarge: "Enlarge", wrap: "Wrap lines", copy: "Copy", more: "More" };
type Tool = keyof typeof LABELS;

/** Reached with the block's own menu instead of Tab, so a block is a single stop. */
export const toolHtml = (tool: Tool) =>
  `<button type="button" class="block-tool" tabindex="-1" data-tool="${tool}" ` +
  `aria-label="${LABELS[tool]}" data-tip="${LABELS[tool]}">${ICONS[tool]}</button>`;

const wrapped = createRoot(() => {
  const [sessions, setSessions] = createSignal<ReadonlySet<string>>(new Set());
  return {
    has: (id: string) => sessions().has(id),
    toggle: (id: string) =>
      setSessions((all) => {
        const next = new Set(all);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
  };
});

/** Long lines of code wrap or scroll, for a whole session. */
export const createWrapping = () => {
  const id = current.id();
  return { on: () => wrapped.has(id), toggle: () => wrapped.toggle(id) };
};
export type Wrapping = ReturnType<typeof createWrapping>;

const NOTE_MS = 6000;
const SHOWN_MS = 2000;

/** Says under a block what went wrong with it. */
function note(block: HTMLElement, text: string) {
  block.querySelector(".block-note")?.remove();
  const line = document.createElement("p");
  line.className = "block-note block-ui";
  line.setAttribute("role", "alert");
  line.textContent = text;
  block.append(line);
  setTimeout(() => line.remove(), NOTE_MS);
}

const attempt = (block: HTMLElement, what: string, action: () => Promise<unknown>) =>
  void action().catch((error) => {
    console.error(`[session] ${what}`, error);
    note(block, `${what}. ${error instanceof Error ? error.message : String(error)}`);
  });

const codeOf = (block: HTMLElement) => (block.querySelector("code")?.textContent ?? "").replace(/\n$/, "");

/** The LaTeX of a formula. */
const formulaIn = (block: HTMLElement) =>
  (block.matches(".math") ? block : block.querySelector<HTMLElement>(".math"))?.dataset.tex ?? null;

const sourceOf = (block: HTMLElement) => block.dataset.source ?? "";

export function copyBlock(block: HTMLElement) {
  copyAs(block, () => {
    if (isDiagram(block))
      return isBroken(block) ? navigator.clipboard.writeText(sourceOf(block)) : copyPicture(sourceOf(block));
    if (isTable(block)) return copyReply(sourceOf(block));
    return navigator.clipboard.writeText(formulaIn(block) ?? codeOf(block));
  });
}

function copyAs(block: HTMLElement, copy: () => Promise<void>) {
  attempt(block, "Couldn't copy it", async () => {
    await copy();
    const button = block.querySelector<HTMLElement>('[data-tool="copy"]');
    if (!button) return;
    button.innerHTML = ICONS.done;
    button.dataset.tip = "Copied";
    setTimeout(() => {
      button.innerHTML = ICONS.copy;
      button.dataset.tip = LABELS.copy;
    }, SHOWN_MS);
  });
}

const saveText = (name: string, extension: string, text: string) => invoke("save_text", { name, extension, text });

/** The project's file a block names, when there is one it can only mean. */
async function fileOf(block: HTMLElement, files: FileContext | undefined): Promise<FileTarget | null> {
  const { path } = block.dataset;
  if (!path || !files) return null;
  try {
    const target = await fileTarget(files, path);
    return target && !target.folder && !target.outside && !target.program ? target : null;
  } catch (error) {
    console.error("[session] could not look up a code block's file", error);
    return null;
  }
}

function codeActions(block: HTMLElement, target: FileTarget | null): MenuAction[] {
  const code = codeOf(block);
  const { path, language = "" } = block.dataset;
  const file: ShownFile | null = target && {
    path: target.path,
    shown: target.shown,
    outside: false,
    line: null,
    endLine: null,
    remembered: null,
    code,
  };
  const save = () => {
    const name = path ? baseName(path) : "code";
    const dot = name.lastIndexOf(".");
    const parts = dot > 0 ? [name.slice(0, dot), name.slice(dot + 1)] : [name, extensionFor(language)];
    return saveText(parts[0], parts[1], `${code}\n`);
  };
  return [
    ...(file
      ? [
          {
            label: "Compare with the file",
            run: () => attempt(block, "Couldn't compare it", () => executeCommand("session.showFile", file)),
          },
          {
            label: editorAction(),
            run: () =>
              attempt(block, "Couldn't open it", async () => {
                const problem = await openInEditor({ path: file.path });
                if (problem) throw new Error(`${problem.title} ${problem.body}`);
              }),
          },
        ]
      : []),
    { label: "Save as…", run: () => attempt(block, "Couldn't save it", save) },
  ];
}

/** Without the mark at the start, Excel reads letters such as é wrong. */
const BOM = "\uFEFF";

function tableActions(block: HTMLElement): MenuAction[] {
  const source = sourceOf(block);
  const copyText = (text: string) => () => copyAs(block, () => navigator.clipboard.writeText(text));
  return [
    { label: "Copy as table", note: "For Word, Excel and mail", run: () => copyBlock(block) },
    { label: "Copy as CSV", run: copyText(toCsv(source)) },
    { label: "Copy as Markdown", run: copyText(source) },
    {
      label: "Save as CSV…",
      separated: true,
      run: () => attempt(block, "Couldn't save it", () => saveText("table", "csv", BOM + toCsv(source))),
    },
  ];
}

function diagramActions(block: HTMLElement): MenuAction[] {
  const source = sourceOf(block);
  const copyText = {
    label: "Copy text",
    run: () => copyAs(block, () => navigator.clipboard.writeText(source)),
  };
  if (isBroken(block)) return [copyText];
  return [
    { label: "Enlarge", run: () => enlarge(block) },
    { label: "Copy as picture", separated: true, run: () => copyBlock(block) },
    copyText,
    {
      label: "Save as PNG…",
      separated: true,
      run: () => attempt(block, "Couldn't save it", () => savePng(source)),
    },
    { label: "Save as SVG…", run: () => attempt(block, "Couldn't save it", () => saveSvg(source)) },
  ];
}

export function enlarge(block: HTMLElement) {
  if (!isDiagram(block) || isBroken(block)) return;
  block.focus({ preventScroll: true });
  diagramViewer.show(sourceOf(block));
}

export const askToFix = (block: HTMLElement) =>
  attempt(block, "Couldn't ask Claude", () => executeCommand("session.draft", { text: block.dataset.ask ?? "" }));

export const actionsOf = async (block: HTMLElement, files: FileContext | undefined): Promise<MenuAction[]> => {
  if (isDiagram(block)) return diagramActions(block);
  if (isTable(block)) return tableActions(block);
  if (block.matches(".math, .math-block")) return [{ label: "Copy formula", run: () => copyBlock(block) }];
  return codeActions(block, await fileOf(block, files));
};

const STEP = 48;

/** Keys for the block that has focus. True when the key was for it. */
export function onBlockKey(e: KeyboardEvent): boolean {
  const block = e.target as HTMLElement;
  if (!block.matches?.(RICH_BLOCK)) return false;
  if (e.ctrlKey && e.key.toLowerCase() === "c" && getSelection()?.isCollapsed !== false) {
    copyBlock(block);
    return true;
  }
  if (e.key === "Enter" && isDiagram(block) && !isBroken(block)) {
    enlarge(block);
    return true;
  }
  if (e.ctrlKey || e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return false;
  block.querySelector(".block-scroll")?.scrollBy({ left: e.key === "ArrowLeft" ? -STEP : STEP });
  return true;
}
