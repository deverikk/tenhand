import { invoke } from "@tauri-apps/api/core";
import type { MarkdownIt, Token } from "markdown-it";
import {
  chipLabel,
  createLinkCache,
  parseGithubLink,
  refLabel,
  shortTitle,
  type GithubRef,
  type LinkState,
} from "./githubLinks";
import "./LinkChips.css";

const BRANCHES = '<circle cx="4.5" cy="3.5" r="1.6"/><circle cx="4.5" cy="12.5" r="1.6"/>';
const PULL_ICONS: Record<string, string> = {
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

export function chipHtml(ref: GithubRef, here: string | null): string {
  return (
    `<a class="gh-chip" href="${escape(ref.url)}" data-gh="${escape(ref.url)}" data-state="unknown"` +
    ` aria-label="${escape(chipLabel(ref))}">${iconSvg(ref.kind, "unknown")}` +
    `<b>${escape(refLabel(ref, here))}</b><span class="gh-title"></span></a>`
  );
}

/** Turns GitHub pull request, issue and commit links into chips; code spans and blocks never hold links. */
export function githubChips(md: MarkdownIt) {
  md.core.ruler.push("github_chips", (state) => {
    const here = (state.env as { repo?: string | null }).repo ?? null;
    for (const block of state.tokens) {
      if (block.type !== "inline" || !block.children) continue;
      const out: Token[] = [];
      const children = block.children;
      for (let i = 0; i < children.length; i++) {
        const token = children[i];
        const ref = token.type === "link_open" ? parseGithubLink(String(token.attrGet("href") ?? "")) : null;
        const end = ref ? children.findIndex((t, j) => j > i && t.type === "link_close") : -1;
        if (!ref || end < 0) {
          out.push(token);
          continue;
        }
        const chip = new state.Token("html_inline", "", 0);
        chip.content = chipHtml(ref, here);
        out.push(chip);
        i = end;
      }
      block.children = out;
    }
  });
}

const URL_IN_TEXT = /https:\/\/github\.com\/[^\s<>"')\]]+/g;

/** A sent message stays plain text apart from its GitHub links. */
export function promptHtml(text: string, here: string | null): string {
  let html = "";
  let last = 0;
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const url = match[0].replace(/[.,;:!?]+$/, "");
    const ref = parseGithubLink(url);
    if (!ref) continue;
    html += escape(text.slice(last, match.index)) + chipHtml(ref, here);
    last = match.index + url.length;
  }
  return html + escape(text.slice(last));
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

export const linkStates = createLinkCache((ref) =>
  invoke<LinkState>("github_link", { owner: ref.owner, repo: ref.repo, kind: ref.kind, id: ref.id }),
);

export const chipRef = (chip: HTMLElement) => parseGithubLink(chip.dataset.gh ?? "");

function paint(chip: HTMLElement, ref: GithubRef, state: LinkState) {
  const shown = state.state === "unknown" ? "unknown" : state.state;
  if (chip.dataset.state !== shown) {
    chip.dataset.state = shown;
    chip
      .querySelector(".gh-icon")
      ?.replaceWith(Object.assign(document.createElement("template"), { innerHTML: iconSvg(ref.kind, shown) }).content);
  }
  const title = chip.querySelector<HTMLElement>(".gh-title");
  if (title) title.textContent = state.state === "unknown" || !state.title ? "" : shortTitle(state.title);
  chip.setAttribute("aria-label", chipLabel(ref, state));
}

export async function refreshChip(chip: HTMLElement) {
  const ref = chipRef(chip);
  if (!ref) return;
  const state = await linkStates.get(ref);
  if (chip.isConnected) paint(chip, ref, state);
}

// State is read when a chip comes into view and when the window regains focus; nothing polls.
const visible = new Set<HTMLElement>();
const observed = new Set<HTMLElement>();
let observer: IntersectionObserver | undefined;

function refreshVisible() {
  for (const chip of visible) {
    if (chip.isConnected) void refreshChip(chip);
    else visible.delete(chip);
  }
}

function watch(chip: HTMLElement) {
  if (!observer) addEventListener("focus", refreshVisible);
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const chip = entry.target as HTMLElement;
      if (!entry.isIntersecting) {
        visible.delete(chip);
        continue;
      }
      visible.add(chip);
      void refreshChip(chip);
    }
  });
  observer.observe(chip);
  observed.add(chip);
}

// Scrolled-away turns unmount, so let go of chips that left the page.
function prune() {
  for (const chip of observed) {
    if (chip.isConnected) continue;
    observer?.unobserve(chip);
    observed.delete(chip);
    visible.delete(chip);
  }
}

export function hydrateChips(root: HTMLElement) {
  prune();
  for (const chip of root.querySelectorAll<HTMLElement>(".gh-chip")) {
    const ref = chipRef(chip);
    const known = ref && linkStates.peek(ref);
    if (ref && known) void known.then((state) => chip.isConnected && paint(chip, ref, state));
    watch(chip);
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
