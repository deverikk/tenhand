import { invoke } from "@tauri-apps/api/core";
import { createFileMemory, messageKey, type Remembered } from "./fileMemory";
import { likelyTarget, parseFileRef, placeText, spokenRef, type FileRef } from "./fileRefs";
import { baseName } from "./paths";
import "./FileLinks.css";

export interface FileTarget {
  path: string;
  shown: string;
  folder: boolean;
  outside: boolean;
  program: boolean;
  lineText: string | null;
}

/** Where the replies on screen work, to tell what their paths mean. */
export interface FileContext {
  message: string;
  cwd: string;
  /** The project's main folder, when the session works in a worktree of it. */
  project: string;
  /** Where Claude started, when it isn't `cwd`, as paths can be from there too. */
  start?: string;
  /** Full paths of the files this session read or edited. */
  touched(): string[];
}

export interface FileLink {
  ref: FileRef;
  context: FileContext;
  targets: FileTarget[];
  remembered?: Remembered;
  /** What the line said when a tool found it, so a click still lands there after the file changed. */
  lineText?: string;
}

const FILE_ICON = '<path d="M4 2h5l3 3v9H4z M9 2v3h3"/>';
const FOLDER_ICON =
  '<path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3L8 4.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"/>';
const OUTSIDE_ICON = '<path d="M6 3.5H3.5v9h9V10M9 3h4v4M13 3 7.5 8.5"/>';

const SAVED = "tenhand.fileLinks";
const FRESH_MS = 5000;

const memory = createFileMemory({
  load: () => globalThis.localStorage?.getItem(SAVED) ?? null,
  save: (text) => globalThis.localStorage?.setItem(SAVED, text),
});

const resolved = new Map<string, { at: number; targets: FileTarget[][] }>();
const links = new WeakMap<Element, FileLink>();
const plain = new WeakMap<Element, Node[]>();

export const fileLinkAt = (node: EventTarget | null) =>
  node instanceof Element ? node.closest<HTMLElement>(".file-chip, [data-file]") : null;

export const linkOf = (chip: Element) => links.get(chip);

/** Makes an element with `data-file` act as a link to a file. Whether the file is there is checked on a click. */
export const bindFile = (element: Element, context: FileContext, ref: FileRef, lineText?: string) =>
  void links.set(element, { ref, context, targets: [], lineText });

const refKey = (ref: FileRef) => ref.path + placeText(ref);

const read = (context: FileContext, refs: FileRef[]) =>
  invoke<FileTarget[][]>("resolve_files", {
    cwd: context.cwd,
    project: context.project || null,
    start: context.start ?? null,
    refs: refs.map(({ path, line }) => ({ path, line })),
  });

/** The one file a path means here, if that is clear. */
export async function fileTarget(context: FileContext, path: string): Promise<FileTarget | null> {
  const [targets] = await read(context, [{ path, line: null, endLine: null }]);
  return likelyTarget(targets, context.touched());
}

export function isGone(link: FileLink): boolean {
  if (!link.targets.length) return true;
  // Another file with the same name isn't the one the message meant.
  return !!link.remembered && !link.targets.some((target) => target.path === link.remembered!.path);
}

/** Looks again right before a click acts, since the file may have moved while the message was on screen. */
export async function refreshLink(link: FileLink): Promise<FileLink> {
  const [targets] = await read(link.context, [link.ref]);
  return { ...link, targets };
}

const svg = (body: string) =>
  Object.assign(document.createElement("template"), {
    innerHTML: `<svg viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`,
  }).content;

function draw(span: HTMLElement, link: FileLink) {
  const { ref } = link;
  const gone = isGone(link);
  const written = span.textContent ?? "";
  const target = link.targets[0];
  const isPath = !!parseFileRef(written);
  const chip = document.createElement("a");
  chip.className = "file-chip";
  chip.classList.toggle("gone", gone);
  chip.setAttribute("role", "link");
  chip.tabIndex = 0;
  chip.append(svg(target?.folder ? FOLDER_ICON : FILE_ICON));
  const name = document.createElement("span");
  name.className = "file-chip-name";
  name.classList.toggle("mono", isPath);
  name.textContent = isPath ? baseName(ref.path) + (target?.folder ? "/" : "") : written;
  chip.append(name);
  if (ref.line) {
    const place = document.createElement("span");
    place.className = "file-chip-place";
    place.textContent = placeText(ref);
    chip.append(place);
  }
  if (target?.outside) chip.append(svg(OUTSIDE_ICON));
  const full = link.targets.length === 1 && !gone ? target.shown : (link.remembered?.shown ?? ref.path);
  chip.setAttribute("aria-label", spokenRef(name.textContent, ref) + (gone ? ", no longer there" : ""));
  chip.dataset.tip = full + placeText(ref);
  links.set(chip, link);
  span.replaceChildren(chip);
}

/** Turns the paths marked in a message into links, for those that exist or once did. */
export async function hydrateFiles(root: HTMLElement, text: string, context: FileContext) {
  const spans = [...root.querySelectorAll<HTMLElement>(".file-ref")];
  if (!spans.length || !context.cwd) return;
  const refs = spans.map((span): FileRef => {
    const { path, line, end } = span.dataset;
    return { path: path!, line: line ? Number(line) : null, endLine: end ? Number(end) : null };
  });
  const message = messageKey(context.cwd, text);

  const paint = (targets: FileTarget[][]) => {
    spans.forEach((span, i) => {
      if (!plain.has(span)) plain.set(span, [...span.childNodes]);
      span.replaceChildren(...plain.get(span)!);
      const remembered = memory.get(message, refKey(refs[i]));
      if (targets[i].length || remembered) draw(span, { ref: refs[i], context, targets: targets[i], remembered });
    });
  };

  const known = resolved.get(message);
  if (known) paint(known.targets);
  if (known && Date.now() - known.at < FRESH_MS) return;
  try {
    const targets = await read(context, refs);
    if (JSON.stringify(targets) !== JSON.stringify(known?.targets)) {
      const single = refs.flatMap((ref, i): [string, Remembered][] => {
        if (targets[i].length !== 1) return [];
        const [{ shown, path, lineText }] = targets[i];
        return [[refKey(ref), { shown, path, lineText }]];
      });
      memory.add(message, Object.fromEntries(single));
      if (root.isConnected && spans[0].isConnected) paint(targets);
    }
    resolved.set(message, { at: Date.now(), targets });
  } catch (error) {
    console.error("[files] could not look up the paths in a message", error);
  }
}
