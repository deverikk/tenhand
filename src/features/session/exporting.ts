import { invoke } from "@tauri-apps/api/core";
import { createRoot, createSignal } from "solid-js";
import { executeCommand, fullTime } from "../../core";
import { forDocuments, svgFile } from "./diagrams";
import { exportBlocks, filesToLoad, type ExportOptions, type LoadedFiles } from "./exportBlocks";
import { loadWhole } from "./earlier";
import type { OpenedSession } from "./feature";
import { formulaDrawer } from "./formulas";
import { createKeyHider } from "./hideKeys";
import type { Turn } from "./messages";
import { runs } from "./runs";
import { loadTranscript } from "./transcript";

export interface Exporting {
  sessionId: string;
  title: string;
}

export type ExportFormat = "html" | "md";

export interface ExportChoice extends ExportOptions {
  format: ExportFormat;
  hideKeys: boolean;
}

export interface Exported {
  path: string;
  size: number;
}

/** The session whose export dialog is open. */
export const [exporting, setExporting] = createRoot(() => createSignal<Exporting | null>(null));

async function openTurns(sessionId: string) {
  if (runs.get(sessionId)?.turns.length) return;
  const session = await executeCommand<OpenedSession>("session.open", { sessionId });
  await loadTranscript(sessionId, session);
}

export async function turnsToExport(sessionId: string): Promise<Turn[]> {
  await openTurns(sessionId);
  await loadWhole(sessionId);
  return runs.get(sessionId)?.turns ?? [];
}

/** The message a session began with. */
export async function firstMessage(sessionId: string): Promise<string> {
  await openTurns(sessionId);
  return (
    runs
      .get(sessionId)
      ?.turns.find((turn) => turn.prompt.trim())
      ?.prompt.trim() ?? ""
  );
}

const dataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("couldn't read a picture"));
    reader.readAsDataURL(blob);
  });

const pictureType = (path: string) => {
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  return `image/${extension === "jpg" ? "jpeg" : extension === "svg" ? "svg+xml" : extension}`;
};

/** Reads the attached pictures and pasted text. One that is gone is only named in the file. */
export async function loadFiles(
  turns: Turn[],
  onProgress: (done: number, total: number) => void,
  stopped: () => boolean,
): Promise<LoadedFiles> {
  const wanted = filesToLoad(turns);
  const loaded = new Map<string, { picture?: string; text?: string }>();
  for (const [index, { kind, path }] of wanted.entries()) {
    if (stopped()) break;
    onProgress(index, wanted.length);
    try {
      if (kind === "text") loaded.set(path, { text: await invoke<string>("read_pasted_text", { path }) });
      else {
        const bytes = await invoke<ArrayBuffer>("read_picture", { path });
        loaded.set(path, { picture: await dataUrl(new Blob([bytes], { type: pictureType(path) })) });
      }
    } catch (error) {
      console.warn("[session] left an attachment out of an export", error);
    }
  }
  return loaded;
}

async function drawDiagrams(sources: string[], clean: (svg: string) => string): Promise<Map<string, string>> {
  const drawn = new Map<string, string>();
  for (const source of sources) {
    try {
      drawn.set(
        source,
        `data:image/svg+xml;charset=utf-8,${encodeURIComponent(clean(svgFile(await forDocuments(source))))}`,
      );
    } catch {
      // One with a mistake stays as it was written.
    }
  }
  return drawn;
}

export function countKeys(turns: Turn[], options: ExportOptions, loaded: LoadedFiles): number {
  const { hide, count } = createKeyHider();
  exportBlocks(turns, options, loaded, hide);
  return count();
}

/** The whole file as text. */
export async function writeExport(
  turns: Turn[],
  title: string,
  choice: ExportChoice,
  loaded: LoadedFiles,
  now = Date.now(),
): Promise<string> {
  const clean = choice.hideKeys ? createKeyHider().hide : (text: string) => text;
  const blocks = exportBlocks(turns, choice, loaded, clean);
  const working = turns.at(-1)?.status === "running";
  const messages = turns.filter(({ prompt, attachments }) => prompt || attachments.length).length;
  const head = {
    title: clean(title),
    about: `Exported from Tenhand, ${fullTime(now)} · ${messages} ${messages === 1 ? "message" : "messages"}`,
    ending: working ? `Claude was still working when this was exported, ${fullTime(now)}.` : null,
  };
  if (choice.format === "md") return (await import("./exportMarkdown")).toMarkdown(blocks, head);
  const { diagramsIn, toHtml } = await import("./exportHtml");
  const [formula, diagrams] = await Promise.all([formulaDrawer(), drawDiagrams(diagramsIn(blocks), clean)]);
  return toHtml(blocks, head, { formula, diagrams });
}

/** Null when the user closes the save dialog. */
export async function saveExport(title: string, format: ExportFormat, text: string): Promise<Exported | null> {
  const name = title.replace(/\s+/g, " ").trim().slice(0, 80) || "Session";
  const path = await invoke<string | null>("export_session", { name, extension: format, text });
  return path ? { path, size: new Blob([text]).size } : null;
}
