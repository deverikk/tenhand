import { openUrl } from "@tauri-apps/plugin-opener";
import MarkdownIt, { type Token } from "markdown-it";
import { createEffect, createSignal, Show } from "solid-js";
import { languageOf, namedFile } from "./codeName";
import { hydrateDiagrams, keepDiagrams } from "./diagramBlocks";
import { shade } from "./diagrams";
import { hydrateFormulas } from "./formulas";
import { formulaOf, math, type Formula } from "./math";
import { baseName } from "./paths";
import {
  actionsOf,
  askToFix,
  enlarge,
  copyBlock,
  createWrapping,
  HAS_MENU,
  onBlockKey,
  RICH_BLOCK,
  toolHtml,
} from "./richBlocks";
import { SessionMenu, type MenuAction } from "./SessionMenu";
import { FOLD_AFTER, tables } from "./tables";
import { highlight } from "./highlight";
import { hydrateFiles, type FileContext } from "./fileChips";
import { fileRefs } from "./fileRefs";
import { copyLink, githubChips, hydrateChips } from "./linkChips";
import "./Markdown.css";

// Raw HTML off: replies are untrusted.
const md = new MarkdownIt({ html: false, linkify: true }).use(math).use(tables).use(githubChips).use(fileRefs);
const { escapeHtml } = md.utils;

interface Point {
  x: number;
  y: number;
}

md.renderer.rules.table_open = (tokens, idx) => {
  const { source, rows } = tokens[idx].meta as { source: string; rows: number };
  const unfold =
    rows > FOLD_AFTER ? `<button type="button" class="table-unfold block-ui">Show all ${rows} rows</button>` : "";
  return (
    `<div class="table-block" tabindex="0" role="group" aria-label="Table" data-source="${escapeHtml(source)}">` +
    `<div class="block-tools block-ui">${toolHtml("copy")}${toolHtml("more")}</div>${unfold}` +
    `<div class="block-scroll"><table>`
  );
};
md.renderer.rules.table_close = () => "</table></div></div>";

const mathHtml = ({ tex, raw, display }: Formula, tag: "span" | "div", name: string) =>
  `<${tag} class="${name}" data-tex="${escapeHtml(tex)}" data-display="${display}">${escapeHtml(raw)}</${tag}>`;
const mathBlock = (formula: Formula) =>
  `<div class="math-block" tabindex="0" role="group" aria-label="Formula">` +
  `<div class="block-tools block-ui">${toolHtml("copy")}</div>${mathHtml(formula, "div", "math block-scroll")}</div>`;
const diagramBlock = (source: string, arriving: boolean) =>
  `<div class="diagram-block" tabindex="0" role="group" aria-label="Diagram" data-source="${escapeHtml(source)}"` +
  `${arriving ? " data-arriving" : ""}>` +
  `<div class="block-tools block-ui">${toolHtml("enlarge")}${toolHtml("copy")}${toolHtml("more")}</div>` +
  `<div class="diagram-view block-scroll"><p class="diagram-wait">Drawing…</p></div></div>`;
md.renderer.rules.math_inline = (tokens, idx) => mathHtml(formulaOf(tokens[idx]), "span", "math");
md.renderer.rules.math_block = (tokens, idx) => mathBlock(formulaOf(tokens[idx]));

/** The words of the paragraph right above a block. */
const above = (tokens: Token[], idx: number) =>
  tokens[idx - 1]?.type === "paragraph_close" ? tokens[idx - 2].content : undefined;

md.renderer.rules.fence = (tokens, idx, _options, env) => {
  const { info, content, map } = tokens[idx];
  const language = languageOf(info);
  if (language === "mermaid" || language === "mmd") {
    const closed = !!map && map[1] - map[0] > content.split("\n").length;
    return diagramBlock(content.trimEnd(), !closed && (env as { chips?: boolean }).chips === false);
  }
  if (language === "math") return mathBlock({ tex: content.trim(), raw: content, display: true });
  const file = namedFile(info, content, above(tokens, idx));
  const name = file ? baseName(file.path) : language;
  const body = highlight(content, language) ?? escapeHtml(content);
  return (
    `<div class="code-block" tabindex="0" role="group" aria-label="${escapeHtml(["Code", name].filter(Boolean).join(", "))}"` +
    ` data-language="${escapeHtml(language)}"${file ? ` data-path="${escapeHtml(file.path)}"` : ""}>` +
    `<div class="code-header block-ui"><span class="code-lang"${file ? ` data-tip="${escapeHtml(file.path)}"` : ""}>` +
    `${escapeHtml(name)}</span>${toolHtml("wrap")}${toolHtml("copy")}${toolHtml("more")}</div>` +
    `<pre class="block-scroll"><code>${body}</code></pre></div>`
  );
};

const EXTERNAL = /^(https?:|mailto:)/i;

export const onLinkClick = (e: MouseEvent) => {
  const target = e.target as Element;
  const link = target.closest("a");
  if (!link) return;
  e.preventDefault();
  const href = link.getAttribute("href") ?? "";
  if (EXTERNAL.test(href)) void openUrl(href).catch((error) => console.error("[markdown] could not open link", error));
};

// Right-click on a chip copies its link.
export const onChipMenu = (e: MouseEvent) => {
  const chip = (e.target as Element).closest<HTMLElement>(".gh-chip");
  if (!chip) return;
  e.preventDefault();
  void copyLink(chip);
};

/**
 * `repo` is the session's GitHub repository, so links into it read as just #123.
 * `files` says where the text's file paths point; without it they stay as text.
 */
export function Markdown(props: {
  text: string;
  repo?: string | null;
  chips?: boolean;
  files?: FileContext;
  /** Names this part of the chat for finding in it. */
  block?: string;
}) {
  let root!: HTMLDivElement;
  const wrapping = createWrapping();
  const [menu, setMenu] = createSignal<{ block: HTMLElement; at: Point; actions: MenuAction[] } | null>(null);
  let asked = 0;

  const openMenu = async (block: HTMLElement, at: Point, all: boolean) => {
    const mine = ++asked;
    const actions = await actionsOf(block, props.files);
    if (mine !== asked || !block.isConnected) return;
    const tools = [
      { label: "Copy", run: () => copyBlock(block) },
      { label: "Wrap lines", checked: wrapping.on(), run: wrapping.toggle },
    ];
    setMenu({
      block,
      at,
      actions:
        all && block.matches(".code-block")
          ? [...tools, { ...actions[0], separated: true }, ...actions.slice(1)]
          : actions,
    });
  };
  const below = (el: Element) => {
    const box = el.getBoundingClientRect();
    return { x: box.left, y: box.bottom + 4 };
  };

  const onClick = (e: MouseEvent) => {
    const unfold = (e.target as Element).closest(".table-unfold");
    if (unfold) {
      const block = unfold.closest<HTMLElement>(".table-block");
      block?.classList.add("whole");
      return block?.focus({ preventScroll: true });
    }
    const diagram = (e.target as Element).closest<HTMLElement>(".diagram-view img, .diagram-ask");
    if (diagram) return (diagram.matches("img") ? enlarge : askToFix)(diagram.closest<HTMLElement>(RICH_BLOCK)!);
    const button = (e.target as Element).closest<HTMLElement>("[data-tool]");
    const block = button?.closest<HTMLElement>(RICH_BLOCK);
    if (!button || !block) return onLinkClick(e);
    if (button.dataset.tool === "enlarge") enlarge(block);
    else if (button.dataset.tool === "wrap") wrapping.toggle();
    else if (button.dataset.tool === "copy") copyBlock(block);
    else void openMenu(block, below(button), false);
  };
  const onMenu = (e: MouseEvent) => {
    onChipMenu(e);
    const block = (e.target as Element).closest<HTMLElement>(HAS_MENU);
    // With text selected, the usual menu has what is needed.
    if (e.defaultPrevented || !block || getSelection()?.isCollapsed === false) return;
    e.preventDefault();
    // The Menu key gives no place of its own.
    const at = e.button === 2 ? { x: e.clientX, y: e.clientY } : below(block.firstElementChild!);
    void openMenu(block, at, true);
  };

  // Not only new text writes the message again, so the effects below follow this.
  const [written, setWritten] = createSignal(0);
  createEffect(() => {
    const restore = keepDiagrams(root);
    root.innerHTML = md.render(props.text, { repo: props.repo ?? null, chips: props.chips, files: !!props.files });
    restore(root);
    hydrateFormulas(root);
    hydrateChips(root);
    if (props.files) void hydrateFiles(root, props.text, props.files);
    setWritten((times) => times + 1);
  });
  createEffect(() => {
    void written();
    void shade();
    hydrateDiagrams(root, !!props.files);
  });
  createEffect(() => {
    void written();
    const on = wrapping.on();
    root.classList.toggle("wrap-code", on);
    for (const button of root.querySelectorAll('[data-tool="wrap"]')) button.setAttribute("aria-pressed", String(on));
  });
  return (
    <>
      <div
        class="markdown"
        data-block={props.block}
        ref={root}
        onClick={onClick}
        onContextMenu={onMenu}
        onKeyDown={(e) => onBlockKey(e) && e.preventDefault()}
      />
      <Show when={menu()}>
        {(shown) => (
          <SessionMenu
            label={shown().block.getAttribute("aria-label") ?? "More"}
            class="block-menu"
            at={shown().at}
            actions={shown().actions}
            onClose={(refocus) => {
              const { block } = shown();
              setMenu(null);
              if (refocus) block.focus({ preventScroll: true });
            }}
          />
        )}
      </Show>
    </>
  );
}
