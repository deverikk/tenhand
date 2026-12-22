import { invoke } from "@tauri-apps/api/core";
import type { MarkdownIt, Token } from "markdown-it";
import {
  chipLabel,
  createLinkCache,
  findRefs,
  parseGithubLink,
  refLabel,
  shortTitle,
  shownKind,
  type GithubRef,
  type LinkState,
} from "./githubLinks";
import "./LinkChips.css";

const BRANCHES = '<circle cx="4.5" cy="3.5" r="1.6"/><circle cx="4.5" cy="12.5" r="1.6"/>';
const CHECKED = `${BRANCHES}<path d="M4.5 5.1v5.8M11.5 8V6.5a2 2 0 0 0-2-2H7.6M9.2 2.9 7.6 4.5l1.6 1.6"/>`;
const PULL_ICONS: Record<string, string> = {
  ready: `${CHECKED}<path d="m9.2 12.6 1.7 1.6 2.9-3.4"/>`,
  failed: `${CHECKED}<path d="m9.8 10.8 3.4 3.4M13.2 10.8l-3.4 3.4"/>`,
  open: `${BRANCHES}<circle cx="11.5" cy="12.5" r="1.6"/><path d="M4.5 5.1v5.8M11.5 10.9V6.5a2 2 0 0 0-2-2H7.6M9.2 2.9 7.6 4.5l1.6 1.6"/>`,
  draft: `${BRANCHES}<circle cx="11.5" cy="12.5" r="1.6"/><path d="M4.5 5.1v5.8M11.5 4v1.2M11.5 7.4v1.2"/>`,
  merged: `${BRANCHES}<circle cx="11.5" cy="8" r="1.6"/><path d="M4.5 5.1v5.8M4.5 5.1c.4 2.2 2.6 2.9 5.4 2.9"/>`,
  closed: `${BRANCHES}<circle cx="11.5" cy="12.5" r="1.6"/><path d="M4.5 5.1v5.8M11.5 8v2.9M9.8 2.8l3.4 3.4M13.2 2.8 9.8 6.2"/>`,
  unknown: `${BRANCHES}<circle cx="11.5" cy="12.5" r="1.6"/><path d="M4.5 5.1v5.8M11.5 10.9V6.5a2 2 0 0 0-2-2H7.6"/>`,
};
const ISSUE_ICONS: Record<string, string> = {
  open: '<circle cx="8" cy="8" r="5.5"/><circle class="dot" cx="8" cy="8" r="1.2"/>',
  closed: '<circle cx="8" cy="8" r="5.5"/><path d="M5.6 8.2 7.3 10l3.2-3.6"/>',
  unknown: '<circle cx="8" cy="8" r="5.5"/>',
};
const COMMIT_ICON = '<circle cx="8" cy="8" r="2.4"/><path d="M1.8 8h3.8M10.4 8h3.8"/>';

export function iconSvg(kind: GithubRef["kind"], state: string): string {
  const body =
    kind === "commit"
      ? COMMIT_ICON
      : kind === "issue"
        ? (ISSUE_ICONS[state] ?? ISSUE_ICONS.unknown)
        : (PULL_ICONS[state] ?? PULL_ICONS.unknown);
  return `<svg class="gh-icon" viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
}

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const titleOf = (state?: LinkState) =>
  state && state.state !== "unknown" && state.title ? shortTitle(state.title) : "";

/** A state already read is drawn in, so the chip doesn't grow once it's on screen. */
export function chipHtml(ref: GithubRef, here: string | null, state?: LinkState): string {
  const shown = state?.state ?? "unknown";
  const kind = shownKind(ref, state);
  return (
    `<a class="gh-chip" href="${escape(ref.url)}" data-gh="${escape(ref.url)}" data-state="${shown}"` +
    ` data-kind="${kind}" aria-label="${escape(chipLabel(ref, state))}">${iconSvg(kind, shown)}` +
    `<b>${escape(refLabel(ref, here))}</b><span class="gh-title">${escape(titleOf(state))}</span></a>`
  );
}

const knownChip = (ref: GithubRef, here: string | null) => chipHtml(ref, here, linkStates.known(ref));

/**
 * Turns GitHub pull request, issue and commit links, and references like #123, into chips.
 * Code spans and blocks are tokens of their own, so they keep their text.
 */
export function githubChips(md: MarkdownIt) {
  md.core.ruler.push("github_chips", (state) => {
    const env = state.env as { repo?: string | null; chips?: boolean };
    if (env.chips === false) return;
    const here = env.repo ?? null;
    const chip = (ref: GithubRef) =>
      Object.assign(new state.Token("html_inline", "", 0), { content: knownChip(ref, here) });
    const text = (content: string) => Object.assign(new state.Token("text", "", 0), { content });
    for (const block of state.tokens) {
      if (block.type !== "inline" || !block.children) continue;
      const out: Token[] = [];
      const children = block.children;
      let inLink = 0;
      for (let i = 0; i < children.length; i++) {
        const token = children[i];
        const ref = token.type === "link_open" ? parseGithubLink(String(token.attrGet("href") ?? "")) : null;
        const end = ref ? children.findIndex((t, j) => j > i && t.type === "link_close") : -1;
        if (ref && end >= 0) {
          out.push(chip(ref));
          i = end;
          continue;
        }
        if (token.type === "link_open") inLink++;
        if (token.type === "link_close") inLink--;
        const refs = token.type === "text" && !inLink ? findRefs(token.content, here) : [];
        if (!refs.length) {
          out.push(token);
          continue;
        }
        let last = 0;
        for (const found of refs) {
          if (found.index > last) out.push(text(token.content.slice(last, found.index)));
          out.push(chip(found.ref));
          last = found.index + found.length;
        }
        if (last < token.content.length) out.push(text(token.content.slice(last)));
      }
      block.children = out;
    }
  });
}

const URL_IN_TEXT = /https:\/\/github\.com\/[^\s<>"')\]]+/g;

function refsHtml(text: string, here: string | null): string {
  let html = "";
  let last = 0;
  for (const found of findRefs(text, here)) {
    html += escape(text.slice(last, found.index)) + knownChip(found.ref, here);
    last = found.index + found.length;
  }
  return html + escape(text.slice(last));
}

/** A sent message stays plain text apart from its GitHub links and references. */
export function promptHtml(text: string, here: string | null): string {
  let html = "";
  let last = 0;
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const url = match[0].replace(/[.,;:!?]+$/, "");
    const ref = parseGithubLink(url);
    if (!ref) continue;
    html += refsHtml(text.slice(last, match.index), here) + knownChip(ref, here);
    last = match.index + url.length;
  }
  return html + refsHtml(text.slice(last), here);
}

const repos = new Map<string, Promise<string | null>>();

/** The owner/name of the folder's GitHub origin, once per folder. */
export function githubRepo(path: string): Promise<string | null> {
  if (!repos.has(path)) {
    repos.set(
      path,
      invoke<string | null>("github_repo", { path }).catch((error) => {
        console.error("[links] could not read the repository", error);
        return null;
      }),
    );
  }
  return repos.get(path)!;
}

const SAVED = "tenhand.linkStates";

export const linkStates = createLinkCache(
  (ref) => invoke<LinkState>("github_link", { owner: ref.owner, repo: ref.repo, kind: ref.kind, id: ref.id }),
  {
    store: {
      load: () => globalThis.localStorage?.getItem(SAVED) ?? null,
      save: (text) => globalThis.localStorage?.setItem(SAVED, text),
    },
  },
);

export const chipRef = (chip: HTMLElement) => parseGithubLink(chip.dataset.gh ?? "");

function paint(chip: HTMLElement, ref: GithubRef, state: LinkState) {
  const kind = shownKind(ref, state);
  if (chip.dataset.state !== state.state || chip.dataset.kind !== kind) {
    // A state that changes under the reader cross-fades; the first fill doesn't need to.
    const fade = chip.dataset.state !== "unknown";
    chip.dataset.state = state.state;
    chip.dataset.kind = kind;
    const icon = Object.assign(document.createElement("template"), { innerHTML: iconSvg(kind, state.state) }).content;
    if (fade) icon.firstElementChild?.classList.add("fade");
    chip.querySelector(".gh-icon")?.replaceWith(icon);
  }
  const title = chip.querySelector<HTMLElement>(".gh-title");
  if (title && title.textContent !== titleOf(state)) title.textContent = titleOf(state);
  chip.setAttribute("aria-label", chipLabel(ref, state));
}

export async function refreshChip(chip: HTMLElement) {
  const ref = chipRef(chip);
  if (!ref) return;
  const state = await linkStates.get(ref);
  if (chip.isConnected) paint(chip, ref, state);
}

const BATCH_WAIT = 1500;

/**
 * Reads every chip in a message, then fills them in one frame, so the text reflows once
 * instead of once per chip. A slow read doesn't hold the rest past BATCH_WAIT.
 */
async function loadChips(root: HTMLElement) {
  const ready = new Map<HTMLElement, [GithubRef, LinkState]>();
  let flushed = false;
  const reads = [...root.querySelectorAll<HTMLElement>(".gh-chip")].map(async (chip) => {
    const ref = chipRef(chip);
    if (!ref) return;
    const state = await linkStates.get(ref);
    if (!flushed) ready.set(chip, [ref, state]);
    else if (chip.isConnected) paint(chip, ref, state);
  });
  if (!reads.length) return;
  await Promise.race([Promise.all(reads), new Promise((done) => setTimeout(done, BATCH_WAIT))]);
  flushed = true;
  requestAnimationFrame(() => {
    for (const [chip, [ref, state]] of ready) if (chip.isConnected) paint(chip, ref, state);
  });
}

// State is read when a message comes into view and when the window regains focus; nothing polls.
const visible = new Set<HTMLElement>();
const observed = new Set<HTMLElement>();
let observer: IntersectionObserver | undefined;

function refreshVisible() {
  for (const root of visible) if (root.isConnected) void loadChips(root);
}

// Scrolled-away turns unmount, so let go of messages that left the page.
function prune() {
  for (const root of observed) {
    if (root.isConnected) continue;
    observer?.unobserve(root);
    observed.delete(root);
    visible.delete(root);
  }
}

/** Call after a message's HTML changes. */
export function hydrateChips(root: HTMLElement) {
  prune();
  if (!observer) addEventListener("focus", refreshVisible);
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const root = entry.target as HTMLElement;
      if (!entry.isIntersecting) visible.delete(root);
      else if (!visible.has(root)) {
        visible.add(root);
        void loadChips(root);
      }
    }
  });
  if (!observed.has(root)) {
    observed.add(root);
    observer.observe(root);
  } else if (visible.has(root)) {
    void loadChips(root);
  }
}

export async function copyLink(chip: HTMLElement) {
  try {
    await navigator.clipboard.writeText(chip.dataset.gh ?? "");
    const title = chip.querySelector<HTMLElement>(".gh-title");
    if (!title) return;
    const was = title.textContent;
    title.textContent = "Link copied";
    setTimeout(() => (title.textContent = was), 1200);
  } catch (error) {
    console.error("[links] could not copy the link", error);
  }
}
